import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage, LeaderboardEntry, PingEvent, RoomState, ToastItem } from '../types';
import { logError, logInfo, logWarn } from '../utils/logger';

export type ConnectionStatus = 'connecting' | 'connected' | 'offline' | 'no_server';

const RAW_BACKEND_URL = (
  import.meta.env.VITE_WS_URL ||
  import.meta.env.VITE_SOCKET_URL ||
  ''
)
  .trim()
  .replace(/\/+$/, '');

const STORAGE_KEY = 'ludouno_session_v1';
const PLAYER_ID_KEY = 'fourfold_player_id_v1';
const ROTATE_PREF_KEY = 'ludouno_autorotate_v1';
const CHAT_KEY_PREFIX = 'ludouno_chat_';
const LEADERBOARD_KEY = 'fourfold_leaderboard_v1';
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  }
  return code;
}

function getOrCreatePlayerId(): string {
  try {
    const existing = localStorage.getItem(PLAYER_ID_KEY);
    if (existing) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(PLAYER_ID_KEY, created);
    return created;
  } catch {
    return `p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function resolveBackendUrls(): { httpBase: string; wsBase: string; missingProdBackend: boolean } {
  if (RAW_BACKEND_URL) {
    const httpBase = RAW_BACKEND_URL.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
    const wsBase = RAW_BACKEND_URL.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    return { httpBase, wsBase, missingProdBackend: false };
  }

  if (typeof window === 'undefined') {
    return { httpBase: '', wsBase: '', missingProdBackend: true };
  }

  const host = window.location.hostname.toLowerCase();
  const isLocal = import.meta.env.DEV || host === 'localhost' || host === '127.0.0.1';
  const wsProto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
  return {
    httpBase: window.location.origin,
    wsBase: `${wsProto}${window.location.host}`,
    missingProdBackend: !isLocal,
  };
}

function loadStoredLeaderboard(): LeaderboardEntry[] {
  try {
    const raw = localStorage.getItem(LEADERBOARD_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStoredLeaderboard(entries: LeaderboardEntry[]) {
  try {
    localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(entries.slice(0, 20)));
  } catch {
    // ignore quota errors
  }
}

function mergeLeaderboards(
  localList: LeaderboardEntry[],
  serverList: LeaderboardEntry[]
): LeaderboardEntry[] {
  const map = new Map<string, LeaderboardEntry>();
  for (const e of localList) {
    if (e && e.key) map.set(e.key, e);
  }
  for (const s of serverList) {
    if (!s || !s.key) continue;
    const prev = map.get(s.key);
    if (!prev || s.games >= prev.games || s.lastPlayedAt > prev.lastPlayedAt) {
      map.set(s.key, {
        ...s,
        wins: Math.max(s.wins, prev?.wins ?? 0),
        games: Math.max(s.games, prev?.games ?? 0),
        piecesHome: Math.max(s.piecesHome, prev?.piecesHome ?? 0),
        catches: Math.max(s.catches, prev?.catches ?? 0),
      });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      const aRate = a.games > 0 ? a.wins / a.games : 0;
      const bRate = b.games > 0 ? b.wins / b.games : 0;
      if (bRate !== aRate) return bRate - aRate;
      if (b.piecesHome !== a.piecesHome) return b.piecesHome - a.piecesHome;
      return b.catches - a.catches;
    })
    .slice(0, 20);
}

interface SavedSession {
  roomCode?: string;
  sessionToken?: string;
  playerName?: string;
}

function loadSavedSession(): SavedSession | null {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    return null;
  }
}

function saveSession(data: SavedSession) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    logWarn('storage', 'Unable to save session to localStorage', err);
  }
}

function loadAutoRotatePref(): boolean {
  try {
    return localStorage.getItem(ROTATE_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

function updateRoomUrlParam(roomCode?: string) {
  try {
    const url = new URL(window.location.href);
    if (roomCode) url.searchParams.set('room', roomCode);
    else url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  } catch (err) {
    logWarn('navigation', 'Failed to update URL room parameter', err);
  }
}

function loadStoredChat(roomCode: string): ChatMessage[] {
  if (!roomCode) return [];
  try {
    const raw = localStorage.getItem(`${CHAT_KEY_PREFIX}${roomCode}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStoredChat(roomCode: string, messages: ChatMessage[]) {
  if (!roomCode) return;
  try {
    localStorage.setItem(`${CHAT_KEY_PREFIX}${roomCode}`, JSON.stringify(messages.slice(-60)));
  } catch {
    // ignore quota errors
  }
}

function mergeChatLists(localList: ChatMessage[], serverList: ChatMessage[]): ChatMessage[] {
  const map = new Map<string, ChatMessage>();
  for (const m of localList) map.set(m.id, m);
  for (const m of serverList) map.set(m.id, m);
  return Array.from(map.values())
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-60);
}

function toWireEnvelope(raw: Record<string, unknown>): { type: string; payload: Record<string, unknown> } {
  const rawType = String(raw.type || '');
  const basePayload =
    raw.payload && typeof raw.payload === 'object'
      ? ({ ...(raw.payload as Record<string, unknown>) })
      : (() => {
          const copy = { ...raw };
          delete copy.type;
          return copy;
        })();

  switch (rawType) {
    case 'create_room':
    case 'join_room':
      return { type: 'join', payload: basePayload };
    case 'rejoin_room':
      return { type: 'rejoin', payload: basePayload };
    case 'select_card':
      return { type: 'play_card', payload: basePayload };
    case 'catch_uno':
      return { type: 'call_caught', payload: basePayload };
    case 'hand_clear_bonus':
      return { type: 'choose_bonus', payload: basePayload };
    case 'overload_token':
      return { type: 'resolve_overload', payload: basePayload };
    case 'rematch':
      return { type: 'restart', payload: basePayload };
    default:
      return { type: rawType, payload: basePayload };
  }
}

export function useSocketGame() {
  const wsRef = useRef<WebSocket | null>(null);
  const manualCloseRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const activeConnTargetRef = useRef<{ roomCode: string; playerName: string } | null>(null);
  const recordedGameKeysRef = useRef<Set<string>>(new Set());
  const actionLockAtRef = useRef<number>(0);
  const playerIdRef = useRef<string>(getOrCreatePlayerId());

  const [connected, setConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [lastPing, setLastPing] = useState<PingEvent | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>(() => loadStoredLeaderboard());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [savedSession, setSavedSession] = useState<SavedSession | null>(() => loadSavedSession());
  const [autoRotate, setAutoRotate] = useState<boolean>(() => loadAutoRotatePref());
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [joinError, setJoinError] = useState<{
    code: string;
    roomCode: string;
    message: string;
  } | null>(null);
  const toastIdRef = useRef(1);
  const keepReconnectRef = useRef(false);

  const showToast = useCallback((message: string, kind: ToastItem['kind'] = 'info') => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev, { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const closeCurrentSocket = useCallback((intentional: boolean) => {
    manualCloseRef.current = intentional;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close(1000, intentional ? 'Client leave' : 'Reset');
      } catch {
        // ignore close error
      }
      wsRef.current = null;
    }
  }, []);

  const recordFinishedGameLocally = useCallback((state: RoomState) => {
    const g = state.game;
    if (!g || g.phase !== 'gameover' || g.winnerId === null) return;
    const key = `${state.roomCode}:${g.startedAt}`;
    if (recordedGameKeysRef.current.has(key)) return;
    recordedGameKeysRef.current.add(key);

    const now = Date.now();
    const updates: LeaderboardEntry[] = [];
    for (const p of g.players) {
      if (!p || p.occupied === false || p.isBot) continue;
      const entryKey = p.name.trim().toLowerCase();
      if (!entryKey) continue;
      updates.push({
        key: entryKey,
        name: p.name,
        color: p.color,
        wins: g.winnerId === p.id ? 1 : 0,
        games: 1,
        piecesHome: p.tokens.filter((t) => t.status === 'finished').length,
        catches: 0,
        lastPlayedAt: now,
      });
    }
    if (updates.length === 0) return;

    setLeaderboard((prev) => {
      const map = new Map<string, LeaderboardEntry>();
      for (const e of prev) map.set(e.key, { ...e });
      for (const u of updates) {
        const cur = map.get(u.key);
        if (cur) {
          cur.wins += u.wins;
          cur.games += u.games;
          cur.piecesHome += u.piecesHome;
          cur.lastPlayedAt = u.lastPlayedAt;
        } else {
          map.set(u.key, u);
        }
      }
      const next = mergeLeaderboards([], Array.from(map.values()));
      saveStoredLeaderboard(next);
      return next;
    });
  }, []);

  const connectToRoomSocket = useCallback(
    (
      roomCode: string,
      playerName: string,
      initialEnvelope: { type: string; payload: Record<string, unknown> }
    ) => {
      const { wsBase, missingProdBackend } = resolveBackendUrls();
      if (missingProdBackend || !wsBase) {
        setConnected(false);
        setConnectionStatus('no_server');
        return;
      }

      closeCurrentSocket(true);
      manualCloseRef.current = false;
      activeConnTargetRef.current = { roomCode, playerName };
      setConnectionStatus('connecting');

      const pid = playerIdRef.current;
      const params = new URLSearchParams({
        room: roomCode,
        playerId: pid,
        name: playerName,
      });
      const wsUrl = `${wsBase}/ws?${params.toString()}`;

      const openSocket = (envOnOpen: { type: string; payload: Record<string, unknown> }) => {
        let ws: WebSocket;
        try {
          ws = new WebSocket(wsUrl);
        } catch (err) {
          logError('socket', 'Failed to construct WebSocket', err);
          setConnected(false);
          setConnectionStatus('offline');
          return;
        }

        wsRef.current = ws;

        ws.onopen = () => {
          reconnectAttemptRef.current = 0;
          setConnected(true);
          setConnectionStatus('connected');
          logInfo('socket', 'Connected to Worker Durable Object', { roomCode, wsUrl });
          try {
            ws.send(JSON.stringify(envOnOpen));
          } catch (err) {
            logError('socket', 'Failed sending initial handshake envelope', err);
          }
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data || '{}'));
            if (!msg || typeof msg.type !== 'string') return;
            const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : msg;

            if (msg.type === 'joined') {
              setJoinError(null);
              const joinedCode = String(payload.roomCode || roomCode);
              const joinedToken = String(payload.sessionToken || '');
              const current = loadSavedSession() || {};
              const next: SavedSession = {
                ...current,
                roomCode: joinedCode,
                sessionToken: joinedToken,
              };
              saveSession(next);
              setSavedSession(next);
              setChatMessages(loadStoredChat(joinedCode));
              logInfo('room', `Joined room ${joinedCode} at seat ${payload.seatIndex}`);
              return;
            }

            if (msg.type === 'left_room') {
              if (!keepReconnectRef.current) {
                const current = loadSavedSession() || {};
                const cleared: SavedSession = { playerName: current.playerName || '' };
                saveSession(cleared);
                setSavedSession(cleared);
              }
              setRoomState(null);
              setChatMessages([]);
              setLastPing(null);
              activeConnTargetRef.current = null;
              if (!keepReconnectRef.current) updateRoomUrlParam();
              closeCurrentSocket(true);
              return;
            }

            if (msg.type === 'rejoin_failed') {
              const current = loadSavedSession() || {};
              const cleared: SavedSession = { playerName: current.playerName || '' };
              saveSession(cleared);
              setSavedSession(cleared);
              activeConnTargetRef.current = null;
              updateRoomUrlParam();
              closeCurrentSocket(true);
              logWarn('room', 'Rejoin failed', payload.message || msg.message);
              return;
            }

            if (msg.type === 'join_failed') {
              const code = String(payload.code || msg.code || 'JOIN_FAILED');
              const failedCode = String(payload.roomCode || msg.roomCode || roomCode);
              const message = String(
                payload.message || msg.message || 'Could not join that room.'
              );
              setJoinError({ code, roomCode: failedCode, message });
              showToast(message, 'error');
              activeConnTargetRef.current = null;
              setConnected(true);
              setConnectionStatus('connected');
              closeCurrentSocket(true);
              return;
            }

            if (msg.type === 'notice') {
              const message = String(payload.message || msg.message || '');
              if (message) showToast(message, 'info');
              return;
            }

            if (msg.type === 'error') {
              actionLockAtRef.current = 0;
              const errText = String(payload.message || msg.message || 'Action rejected.');
              logWarn('server', errText);
              showToast(errText, 'error');
              return;
            }

            if (msg.type === 'chat_message' && msg.message && msg.roomCode) {
              setChatMessages((prev) => {
                const merged = mergeChatLists(prev, [msg.message as ChatMessage]);
                saveStoredChat(msg.roomCode, merged);
                return merged;
              });
              return;
            }

            if (msg.type === 'player_ping' && msg.ping) {
              setLastPing(msg.ping as PingEvent);
              return;
            }

            if (msg.type === 'leaderboard' && Array.isArray(msg.entries)) {
              setLeaderboard((prev) => {
                const merged = mergeLeaderboards(prev, msg.entries as LeaderboardEntry[]);
                saveStoredLeaderboard(merged);
                return merged;
              });
              return;
            }

            if (msg.type === 'state_update' || msg.type === 'state') {
              const stateMsg = payload as RoomState;
              if (typeof stateMsg.serverNow === 'number') {
                setClockOffsetMs(Date.now() - stateMsg.serverNow);
              }
              setRoomState(stateMsg);
              recordFinishedGameLocally(stateMsg);
              if (stateMsg.roomCode && Array.isArray(stateMsg.chatHistory)) {
                const localCached = loadStoredChat(stateMsg.roomCode);
                const merged = mergeChatLists(localCached, stateMsg.chatHistory);
                saveStoredChat(stateMsg.roomCode, merged);
                setChatMessages(merged);
              }
            }
          } catch (err) {
            logError('socket', 'Error processing WebSocket message', err);
          }
        };

        ws.onerror = () => {
          logWarn('socket', 'WebSocket transport error');
        };

        ws.onclose = () => {
          wsRef.current = null;
          if (manualCloseRef.current) {
            return;
          }
          setConnected(false);
          setConnectionStatus('offline');

          const target = activeConnTargetRef.current;
          if (!target) return;

          const attempt = reconnectAttemptRef.current;
          const delayMs = Math.min(10000, 1000 * Math.pow(2, attempt));
          reconnectAttemptRef.current = Math.min(attempt + 1, 6);
          logInfo('socket', `Reconnecting to ${target.roomCode} in ${delayMs}ms`);

          reconnectTimerRef.current = window.setTimeout(() => {
            if (manualCloseRef.current) return;
            const sess = loadSavedSession();
            openSocket({
              type: 'rejoin',
              payload: {
                roomCode: target.roomCode,
                sessionToken: sess?.sessionToken,
                playerId: playerIdRef.current,
                playerName: target.playerName,
              },
            });
          }, delayMs);
        };
      };

      openSocket(initialEnvelope);
    },
    [closeCurrentSocket, recordFinishedGameLocally, showToast]
  );

  // Initial /health probe & optional automatic session rejoin
  useEffect(() => {
    let cancelled = false;
    const { httpBase, missingProdBackend } = resolveBackendUrls();

    if (missingProdBackend || !httpBase) {
      setConnected(false);
      setConnectionStatus('no_server');
      return;
    }

    fetch(`${httpBase}/health`, { method: 'GET' })
      .then(async (res) => {
        if (cancelled) return;
        const body = await res.text();
        if (res.ok && body.trim() === 'ok') {
          setConnected(true);
          setConnectionStatus('connected');
        } else {
          setConnected(false);
          setConnectionStatus('no_server');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConnected(false);
          setConnectionStatus('offline');
        }
      });

    const sess = loadSavedSession();
    const urlRoom = (new URLSearchParams(window.location.search).get('room') || '')
      .trim()
      .toUpperCase();
    if (sess?.roomCode && sess?.sessionToken && (!urlRoom || urlRoom === sess.roomCode)) {
      connectToRoomSocket(sess.roomCode, sess.playerName || 'Player', {
        type: 'rejoin',
        payload: {
          roomCode: sess.roomCode,
          sessionToken: sess.sessionToken,
          playerId: playerIdRef.current,
          playerName: sess.playerName || 'Player',
        },
      });
    }

    return () => {
      cancelled = true;
      closeCurrentSocket(true);
    };
  }, [closeCurrentSocket, connectToRoomSocket]);

  const send = useCallback(
    (rawPayload: Record<string, unknown>) => {
      const rawType = String(rawPayload.type || '');

      if (rawType === 'get_leaderboard') {
        setLeaderboard(loadStoredLeaderboard());
        return;
      }

      if (rawType === 'create_room') {
        const requested = String(rawPayload.roomCode || '')
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 4);
        const roomCode = requested.length === 4 ? requested : generateRoomCode();
        const playerName = String(rawPayload.playerName || 'Player 1').trim() || 'Player 1';
        setJoinError(null);
        connectToRoomSocket(roomCode, playerName, {
          type: 'join',
          payload: {
            roomCode,
            playerName,
            playerId: playerIdRef.current,
            intent: 'create',
          },
        });
        return;
      }

      if (rawType === 'join_room') {
        const roomCode = String(rawPayload.roomCode || '')
          .trim()
          .toUpperCase()
          .slice(0, 12);
        const playerName = String(rawPayload.playerName || 'Player').trim() || 'Player';
        if (!roomCode) return;
        const sess = loadSavedSession();
        setJoinError(null);
        connectToRoomSocket(roomCode, playerName, {
          type: 'join',
          payload: {
            roomCode,
            playerName,
            playerId: playerIdRef.current,
            intent: 'join',
            sessionToken:
              sess?.roomCode === roomCode && sess?.sessionToken ? sess.sessionToken : undefined,
          },
        });
        return;
      }

      if (rawType === 'rejoin_room') {
        const roomCode = String(rawPayload.roomCode || '')
          .trim()
          .toUpperCase()
          .slice(0, 12);
        const sess = loadSavedSession();
        if (!roomCode) return;
        connectToRoomSocket(roomCode, sess?.playerName || 'Player', {
          type: 'rejoin',
          payload: {
            roomCode,
            sessionToken: rawPayload.sessionToken || sess?.sessionToken,
            playerId: playerIdRef.current,
            playerName: sess?.playerName || 'Player',
          },
        });
        return;
      }

      const envelope = toWireEnvelope(rawPayload);
      const isTurnAction =
        envelope.type === 'play_card' ||
        envelope.type === 'choose_color' ||
        envelope.type === 'token_action' ||
        envelope.type === 'draw_card' ||
        envelope.type === 'pass_after_draw' ||
        envelope.type === 'take_pending_draw' ||
        envelope.type === 'choose_bonus' ||
        envelope.type === 'resolve_overload';

      if (isTurnAction) {
        const now = Date.now();
        if (now - actionLockAtRef.current < 250) return;
        actionLockAtRef.current = now;
      }

      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        logWarn('socket', `Attempted to send "${envelope.type}" while WebSocket is not open`);
        return;
      }

      try {
        ws.send(JSON.stringify(envelope));
      } catch (err) {
        logError('socket', `Failed to send "${envelope.type}"`, err);
      }
    },
    [connectToRoomSocket]
  );

  const toggleAutoRotate = useCallback(() => {
    setAutoRotate((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(ROTATE_PREF_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const rememberName = useCallback((playerName: string) => {
    const existing = loadSavedSession() || {};
    const updated = { ...existing, playerName };
    saveSession(updated);
    setSavedSession(updated);
  }, []);

  const dismissReconnect = useCallback(() => {
    const existing = loadSavedSession() || {};
    const cleared = { playerName: existing.playerName || '' };
    saveSession(cleared);
    setSavedSession(cleared);
    updateRoomUrlParam();
  }, []);

  const leaveRoom = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'leave_room', payload: {} }));
      } catch {
        // ignore send error
      }
    }
    // Leaving mid-match keeps the saved session so the landing screen can
    // offer Rejoin until the match ends; leaving a lobby frees the seat
    // server-side, so there is nothing to rejoin.
    const keepReconnect = Boolean(roomState && roomState.status === 'playing');
    keepReconnectRef.current = keepReconnect;
    const existing = loadSavedSession() || {};
    if (!keepReconnect) {
      const cleared = { playerName: existing.playerName || '' };
      saveSession(cleared);
      setSavedSession(cleared);
      updateRoomUrlParam();
    }
    setRoomState(null);
    setChatMessages([]);
    setLastPing(null);
    activeConnTargetRef.current = null;
    closeCurrentSocket(true);
  }, [closeCurrentSocket, roomState]);

  const sendChat = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      send({ type: 'send_chat', payload: { text: trimmed } });
    },
    [send]
  );

  const sendPing = useCallback(() => {
    send({ type: 'send_ping', payload: {} });
  }, [send]);

  const clearLocalChat = useCallback(() => {
    if (roomState?.roomCode) {
      try {
        localStorage.removeItem(`${CHAT_KEY_PREFIX}${roomState.roomCode}`);
      } catch {
        // ignore storage errors
      }
    }
    setChatMessages([]);
  }, [roomState?.roomCode]);

  const copyInvite = useCallback(() => {
    if (!roomState?.roomCode) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${roomState.roomCode}`;
    const isCoarsePointer =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(pointer: coarse)').matches);

    if (isCoarsePointer && typeof navigator.share === 'function') {
      navigator
        .share({
          title: `Join Fourfold (${roomState.roomCode})`,
          text: `Play Fourfold with me! Room code: ${roomState.roomCode}`,
          url,
        })
        .catch((err) => {
          if (err && (err as Error).name === 'AbortError') return;
          if (navigator.clipboard?.writeText) {
            navigator.clipboard
              .writeText(url)
              .then(() => showToast(`Invite link copied (${roomState.roomCode})`, 'success'))
              .catch(() => showToast(`Room Code: ${roomState.roomCode}`, 'info'));
          } else {
            showToast(`Room Code: ${roomState.roomCode}`, 'info');
          }
        });
      return;
    }

    const fallbackCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(
          ok
            ? `Invite link copied for Room ${roomState.roomCode}!`
            : `Room Code: ${roomState.roomCode}`,
          ok ? 'success' : 'info'
        );
      } catch {
        showToast(`Room Code: ${roomState.roomCode}`, 'info');
      }
    };

    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(() => showToast(`Invite link copied for Room ${roomState.roomCode}!`, 'success'))
        .catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }, [roomState?.roomCode, showToast]);

  return {
    connected,
    connectionStatus,
    roomState,
    chatMessages,
    lastPing,
    leaderboard,
    toasts,
    savedSession,
    autoRotate,
    clockOffsetMs,
    send,
    sendChat,
    sendPing,
    clearLocalChat,
    showToast,
    toggleAutoRotate,
    rememberName,
    dismissReconnect,
    leaveRoom,
    copyInvite,
    joinError,
    clearJoinError: () => setJoinError(null),
  };
}
