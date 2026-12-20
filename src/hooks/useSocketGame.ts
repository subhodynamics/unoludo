import { useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import type { ChatMessage, LeaderboardEntry, PingEvent, RoomState, ToastItem } from '../types';
import type { LocalSoloSession } from '../utils/localGame';

export type ConnectionStatus = 'connecting' | 'connected' | 'offline' | 'no_server';

const CONFIGURED_SOCKET_URL = (import.meta.env.VITE_SOCKET_URL || '').trim().replace(/\/+$/, '');

const STORAGE_KEY = 'ludouno_session_v1';
const ROTATE_PREF_KEY = 'ludouno_autorotate_v1';
const CHAT_KEY_PREFIX = 'ludouno_chat_';
const LEADERBOARD_KEY = 'fourfold_leaderboard_v1';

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
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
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

export function useSocketGame() {
  const socketRef = useRef<Socket | null>(null);
  const localSessionRef = useRef<LocalSoloSession | null>(null);
  const actionLockAtRef = useRef<number>(0);
  const [connected, setConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [lastPing, setLastPing] = useState<PingEvent | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>(() => loadStoredLeaderboard());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [savedSession, setSavedSession] = useState<SavedSession | null>(() => loadSavedSession());
  const [autoRotate, setAutoRotate] = useState<boolean>(
    () => localStorage.getItem(ROTATE_PREF_KEY) !== 'false'
  );
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const toastIdRef = useRef(1);

  const showToast = useCallback((message: string, kind: ToastItem['kind'] = 'info') => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev, { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const send = useCallback(
    (payload: Record<string, unknown>) => {
      if (localSessionRef.current) {
        localSessionRef.current.handle(payload);
        return;
      }
      const type = String(payload.type || '');
      const isTurnAction =
        type === 'select_card' ||
        type === 'choose_color' ||
        type === 'token_action' ||
        type === 'draw_card' ||
        type === 'pass_after_draw' ||
        type === 'take_pending_draw' ||
        type === 'hand_clear_bonus' ||
        type === 'overload_token';

      if (isTurnAction) {
        const now = Date.now();
        if (now - actionLockAtRef.current < 900) return;
        actionLockAtRef.current = now;
      }

      socketRef.current?.emit('msg', payload);
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;

    const attachSocket = () => {
      if (cancelled) return;
      if (CONFIGURED_SOCKET_URL) {
        // Trigger Render Free cold-start wake immediately in parallel with socket connect
        fetch(`${CONFIGURED_SOCKET_URL}/health`, { mode: 'no-cors' }).catch(() => {});
      }
      socket = io(CONFIGURED_SOCKET_URL || undefined, {
        transports: ['websocket', 'polling'],
        timeout: 25000,
        reconnectionAttempts: 24,
        reconnectionDelay: 1500,
        reconnectionDelayMax: 4000,
      });
      socketRef.current = socket;

      socket.on('connect', () => {
        setConnected(true);
        setConnectionStatus('connected');
        socket?.emit('msg', { type: 'get_leaderboard' });
        const sess = loadSavedSession();
        const urlRoom = (new URLSearchParams(window.location.search).get('room') || '')
          .trim()
          .toUpperCase();
        if (sess?.roomCode && sess?.sessionToken && (!urlRoom || urlRoom === sess.roomCode)) {
          socket?.emit('msg', {
            type: 'rejoin_room',
            roomCode: sess.roomCode,
            sessionToken: sess.sessionToken,
          });
        }
      });

      socket.on('disconnect', () => {
        setConnected(false);
        setConnectionStatus('offline');
      });

      socket.on('connect_error', () => {
        setConnected(false);
        setConnectionStatus('offline');
      });

      socket.on('msg', (msg: any) => {
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'joined') {
          const current = loadSavedSession() || {};
          const next: SavedSession = {
            ...current,
            roomCode: msg.roomCode,
            sessionToken: msg.sessionToken,
          };
          saveSession(next);
          setSavedSession(next);
          setChatMessages(loadStoredChat(msg.roomCode));
          const url = new URL(window.location.href);
          url.searchParams.set('room', msg.roomCode);
          window.history.replaceState({}, '', url.toString());
          return;
        }

        if (msg.type === 'left_room') {
          const current = loadSavedSession() || {};
          const cleared: SavedSession = { playerName: current.playerName || '' };
          saveSession(cleared);
          setSavedSession(cleared);
          setRoomState(null);
          setChatMessages([]);
          setLastPing(null);
          const url = new URL(window.location.href);
          url.searchParams.delete('room');
          window.history.replaceState({}, '', url.toString());
          return;
        }

        if (msg.type === 'rejoin_failed') {
          const current = loadSavedSession() || {};
          const cleared: SavedSession = { playerName: current.playerName || '' };
          saveSession(cleared);
          setSavedSession(cleared);
          return;
        }

        if (msg.type === 'error') {
          actionLockAtRef.current = 0;
          showToast(msg.message || 'Action rejected.', 'error');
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

        if (msg.type === 'state') {
          actionLockAtRef.current = 0;
          const stateMsg = msg as RoomState;
          if (stateMsg.serverNow) {
            setClockOffsetMs(stateMsg.serverNow - Date.now());
          }
          setRoomState(stateMsg);
          if (stateMsg.roomCode && Array.isArray(stateMsg.chatHistory)) {
            const localCached = loadStoredChat(stateMsg.roomCode);
            const merged = mergeChatLists(localCached, stateMsg.chatHistory);
            saveStoredChat(stateMsg.roomCode, merged);
            setChatMessages(merged);
          }
        }
      });
    };

    // In production when no VITE_SOCKET_URL is configured (e.g. static Vercel),
    // verify `/health` once before opening Socket.IO so we don't spam 404s.
    if (!import.meta.env.DEV && !CONFIGURED_SOCKET_URL) {
      fetch('/health', { cache: 'no-store' })
        .then(async (res) => {
          const ct = res.headers.get('content-type') || '';
          if (res.ok && ct.includes('application/json')) {
            const data = (await res.json()) as { ok?: boolean };
            if (data?.ok) {
              attachSocket();
              return;
            }
          }
          if (!cancelled) {
            setConnected(false);
            setConnectionStatus('no_server');
          }
        })
        .catch(() => {
          if (!cancelled) {
            setConnected(false);
            setConnectionStatus('no_server');
          }
        });
    } else {
      attachSocket();
    }

    return () => {
      cancelled = true;
      localSessionRef.current?.destroy();
      localSessionRef.current = null;
      socket?.disconnect();
      socketRef.current = null;
    };
  }, [showToast]);

  const toggleAutoRotate = useCallback(() => {
    setAutoRotate((prev) => {
      const next = !prev;
      localStorage.setItem(ROTATE_PREF_KEY, String(next));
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
  }, []);

  const startSoloGame = useCallback(
    async (playerName: string) => {
      localSessionRef.current?.destroy();
      const { LocalSoloSession } = await import('../utils/localGame');
      setChatMessages([]);
      setLastPing(null);
      const session = new LocalSoloSession(playerName, {
        onState: (state) => setRoomState(state),
        onChat: (_code, msg) => {
          setChatMessages((prev) => [...prev.slice(-59), msg]);
        },
        onPing: (ping) => setLastPing(ping),
        onError: (message) => showToast(message, 'error'),
      });
      localSessionRef.current = session;
      session.handle({ type: 'start_game' });
    },
    [showToast]
  );

  const leaveRoom = useCallback(() => {
    if (localSessionRef.current) {
      localSessionRef.current.destroy();
      localSessionRef.current = null;
      setRoomState(null);
      setChatMessages([]);
      setLastPing(null);
      return;
    }
    send({ type: 'leave_room' });
    const existing = loadSavedSession() || {};
    const cleared = { playerName: existing.playerName || '' };
    saveSession(cleared);
    setSavedSession(cleared);
    setRoomState(null);
    setChatMessages([]);
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  }, [send]);

  const sendChat = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      send({ type: 'send_chat', text: trimmed });
    },
    [send]
  );

  const sendPing = useCallback(() => {
    send({ type: 'send_ping' });
  }, [send]);

  const clearLocalChat = useCallback(() => {
    if (roomState?.roomCode) {
      localStorage.removeItem(`${CHAT_KEY_PREFIX}${roomState.roomCode}`);
    }
    setChatMessages([]);
  }, [roomState?.roomCode]);

  const copyInvite = useCallback(() => {
    if (!roomState?.roomCode) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${roomState.roomCode}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(() => showToast(`Invite link copied for Room ${roomState.roomCode}!`, 'success'))
        .catch(() => showToast(`Room Code: ${roomState.roomCode}`, 'info'));
    } else {
      showToast(`Room Code: ${roomState.roomCode}`, 'info');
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
    startSoloGame,
    leaveRoom,
    copyInvite,
  };
}
