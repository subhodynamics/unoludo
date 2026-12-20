/**
 * Authoritative in-memory Multiplayer Room Manager.
 * Enforces card privacy (each socket only receives its own private hand),
 * validates every action via engine.js, runs 30s turn timers, and drives Bot seats.
 */
'use strict';

const crypto = require('crypto');
const C = require('../js/constants.js');
const E = require('../js/engine.js');
const BotAI = require('./bot-ai.js');

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TURN_DURATION_MS = 30000;
const BOT_STEP_DELAY_MS = 280;
const UNPLAYABLE_DRAW_DELAY_MS = 700;
const ROOM_IDLE_TTL_MS = 20 * 60 * 1000;
const GAMEOVER_IDLE_TTL_MS = 5 * 60 * 1000;
const GC_INTERVAL_MS = 60 * 1000;
const MAX_ROOMS = 200;
const MAX_LEADERBOARD_ENTRIES = 250;
const CHAT_HISTORY_LIMIT = 40;

class RoomManager {
  constructor() {
    this.rooms = new Map();
    this.socketToSession = new Map(); // ws.id -> { roomCode, seatIndex }
    this.leaderboard = new Map(); // normalizedName -> { name, color, wins, games, piecesHome, catches, lastPlayedAt }

    this._gcInterval = setInterval(() => this._gcOldRooms(), GC_INTERVAL_MS);
    if (this._gcInterval.unref) this._gcInterval.unref();
  }

  _hasOnlineHuman(room) {
    return room.seats.some((s) => s.occupied && !s.isBot && s.online);
  }

  _ensureLeaderboardEntry(name, color) {
    const cleanName = this._cleanName(name, 'Player');
    const key = cleanName.toLowerCase();
    let entry = this.leaderboard.get(key);
    if (!entry) {
      entry = {
        key,
        name: cleanName,
        color: color || 'red',
        wins: 0,
        games: 0,
        piecesHome: 0,
        catches: 0,
        lastPlayedAt: Date.now(),
      };
      this.leaderboard.set(key, entry);
      if (this.leaderboard.size > MAX_LEADERBOARD_ENTRIES) {
        const oldestKey = this.leaderboard.keys().next().value;
        if (oldestKey !== undefined) this.leaderboard.delete(oldestKey);
      }
    } else {
      entry.name = cleanName;
      if (color) entry.color = color;
    }
    return entry;
  }

  _recordCatch(seat) {
    if (!seat || seat.isBot || !seat.occupied) return;
    const entry = this._ensureLeaderboardEntry(seat.name, seat.color);
    entry.catches += 1;
    entry.lastPlayedAt = Date.now();
  }

  _recordMatchResult(room) {
    const g = room.game;
    if (!g || g.phase !== 'gameover' || g._leaderboardRecorded) return;
    g._leaderboardRecorded = true;
    const now = Date.now();
    for (const p of g.players) {
      if (p.occupied === false || p.isBot) continue;
      const entry = this._ensureLeaderboardEntry(p.name, p.color);
      entry.games += 1;
      if (g.winnerId === p.id) entry.wins += 1;
      entry.piecesHome += p.tokens.filter((t) => t.status === 'finished').length;
      entry.lastPlayedAt = now;
    }
  }

  getLeaderboard() {
    return Array.from(this.leaderboard.values())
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

  sendLeaderboard(ws) {
    ws.sendJson({
      type: 'leaderboard',
      entries: this.getLeaderboard(),
    });
  }

  _broadcastLeaderboard(room) {
    const entries = this.getLeaderboard();
    for (const s of room.seats) {
      if (s.ws && !s.ws.closed) {
        s.ws.sendJson({ type: 'leaderboard', entries });
      }
    }
  }

  _generateRoomCode() {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return crypto.randomBytes(2).toString('hex').toUpperCase();
  }

  _cleanName(rawName, fallback) {
    const cleaned = String(rawName || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 18);
    return cleaned || fallback;
  }

  createRoom(ws, playerName) {
    this.detachSocket(ws);

    if (this.rooms.size >= MAX_ROOMS) {
      this._gcOldRooms();
      if (this.rooms.size >= MAX_ROOMS) {
        ws.sendJson({ type: 'error', message: 'Server is at room capacity. Try again shortly or play Solo!' });
        return null;
      }
    }

    const code = this._generateRoomCode();
    const sessionToken = crypto.randomBytes(16).toString('hex');
    const cleanHostName = this._cleanName(playerName, 'Player 1');

    const seats = C.PLAYERS.map((p, idx) => ({
      seatIndex: idx,
      color: p.color,
      defaultName: p.name,
      name: idx === 0 ? cleanHostName : p.name,
      occupied: idx === 0,
      isBot: false,
      online: idx === 0,
      sessionToken: idx === 0 ? sessionToken : null,
      ws: idx === 0 ? ws : null,
    }));

    const room = {
      code,
      hostSeat: 0,
      status: 'lobby', // 'lobby' | 'playing' | 'gameover'
      settings: {
        gameMode: 'simple', // 'simple' | 'hybrid'
        finishMode: C.FINISH_MODES.BOUNCE,
        turnTimerEnabled: true,
      },
      seats,
      chatHistory: [],
      game: null,
      turnTimerHandle: null,
      botTimerHandle: null,
      drawPauseHandle: null,
      turnDeadline: null,
      lastActivity: Date.now(),
    };

    this.rooms.set(code, room);
    this.socketToSession.set(ws.id, { roomCode: code, seatIndex: 0 });

    ws.sendJson({
      type: 'joined',
      roomCode: code,
      seatIndex: 0,
      sessionToken,
    });
    this.broadcastRoomState(room, { includeChat: true });
    return room;
  }

  joinRoom(ws, rawCode, playerName) {
    const code = String(rawCode || '').trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      ws.sendJson({ type: 'error', message: `Room "${code}" not found.` });
      return null;
    }

    if (room.status !== 'lobby') {
      ws.sendJson({ type: 'error', message: 'Game already in progress. Use your reconnect link or start a new room.' });
      return null;
    }

    // Find first unoccupied seat (or allow replacing a bot if room has a bot? Prefer open seat first, then bot)
    let seat = room.seats.find((s) => !s.occupied);
    if (!seat) {
      seat = room.seats.find((s) => s.isBot);
    }
    if (!seat) {
      ws.sendJson({ type: 'error', message: `Room ${code} is already full (4/4 players).` });
      return null;
    }

    this.detachSocket(ws);

    const sessionToken = crypto.randomBytes(16).toString('hex');
    seat.occupied = true;
    seat.isBot = false;
    seat.online = true;
    seat.name = this._cleanName(playerName, `Player ${seat.seatIndex + 1}`);
    seat.sessionToken = sessionToken;
    seat.ws = ws;
    room.lastActivity = Date.now();

    this.socketToSession.set(ws.id, { roomCode: code, seatIndex: seat.seatIndex });

    ws.sendJson({
      type: 'joined',
      roomCode: code,
      seatIndex: seat.seatIndex,
      sessionToken,
    });
    this.broadcastRoomState(room, { includeChat: true });
    return room;
  }

  rejoinRoom(ws, rawCode, sessionToken) {
    const code = String(rawCode || '').trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      ws.sendJson({ type: 'rejoin_failed', message: 'Room no longer exists.' });
      return null;
    }

    const seat = room.seats.find((s) => s.sessionToken && s.sessionToken === sessionToken);
    if (!seat) {
      ws.sendJson({ type: 'rejoin_failed', message: 'Session expired or invalid.' });
      return null;
    }

    this.detachSocket(ws);

    // Replace previous socket reference cleanly
    if (seat.ws && seat.ws.id !== ws.id) {
      this.socketToSession.delete(seat.ws.id);
    }
    seat.ws = ws;
    seat.online = true;
    room.lastActivity = Date.now();
    this.socketToSession.set(ws.id, { roomCode: code, seatIndex: seat.seatIndex });

    ws.sendJson({
      type: 'joined',
      roomCode: code,
      seatIndex: seat.seatIndex,
      sessionToken: seat.sessionToken,
    });
    const timersWerePaused =
      room.status === 'playing' &&
      room.game &&
      room.game.phase !== 'gameover' &&
      !room.botTimerHandle &&
      !room.turnTimerHandle &&
      !room.drawPauseHandle;
    if (timersWerePaused) {
      this._onStateChanged(room, { includeChat: true });
    } else {
      this.broadcastRoomState(room, { includeChat: true });
    }
    return room;
  }

  detachSocket(ws) {
    const info = this.socketToSession.get(ws.id);
    if (!info) return;
    this.socketToSession.delete(ws.id);

    const room = this.rooms.get(info.roomCode);
    if (!room) return;
    const seat = room.seats[info.seatIndex];
    if (seat && seat.ws && seat.ws.id === ws.id) {
      seat.online = false;
      seat.ws = null;
      if (!this._hasOnlineHuman(room)) {
        this._clearRoomTimers(room);
        room.turnDeadline = null;
      } else {
        this.broadcastRoomState(room);
      }
    }
  }

  leaveRoom(ws) {
    const info = this.socketToSession.get(ws.id);
    if (!info) return;
    this.socketToSession.delete(ws.id);

    const room = this.rooms.get(info.roomCode);
    if (!room) return;

    const seat = room.seats[info.seatIndex];
    if (room.status === 'lobby' && seat) {
      seat.occupied = false;
      seat.isBot = false;
      seat.online = false;
      seat.name = seat.defaultName;
      seat.sessionToken = null;
      seat.ws = null;

      // Reassign host if host left lobby
      if (room.hostSeat === info.seatIndex) {
        const nextHuman = room.seats.find((s) => s.occupied && !s.isBot);
        if (nextHuman) {
          room.hostSeat = nextHuman.seatIndex;
        } else {
          this._clearRoomTimers(room);
          this.rooms.delete(room.code);
          ws.sendJson({ type: 'left_room' });
          return;
        }
      }
    } else if (seat) {
      // Mid-game leave marks offline so they can reconnect
      seat.online = false;
      seat.ws = null;
    }

    ws.sendJson({ type: 'left_room' });
    if (!this._hasOnlineHuman(room)) {
      this._clearRoomTimers(room);
      room.turnDeadline = null;
    } else {
      this.broadcastRoomState(room);
    }
  }

  _requireHostLobby(ws) {
    const info = this.socketToSession.get(ws.id);
    if (!info) return null;
    const room = this.rooms.get(info.roomCode);
    if (!room || room.status !== 'lobby' || room.hostSeat !== info.seatIndex) {
      ws.sendJson({ type: 'error', message: 'Only the host can modify lobby settings.' });
      return null;
    }
    return { room, seatIndex: info.seatIndex };
  }

  toggleSeatBot(ws, targetSeatIndex) {
    const ctx = this._requireHostLobby(ws);
    if (!ctx) return;
    const { room } = ctx;
    const seat = room.seats[targetSeatIndex];
    if (!seat || targetSeatIndex === room.hostSeat) return;

    if (seat.occupied && !seat.isBot) {
      ws.sendJson({ type: 'error', message: 'Seat is occupied by a human player.' });
      return;
    }

    if (seat.isBot) {
      seat.occupied = false;
      seat.isBot = false;
      seat.online = false;
      seat.name = seat.defaultName;
    } else {
      seat.occupied = true;
      seat.isBot = true;
      seat.online = true;
      seat.name = `${seat.defaultName} Bot`;
    }
    room.lastActivity = Date.now();
    this.broadcastRoomState(room);
  }

  fillBots(ws) {
    const ctx = this._requireHostLobby(ws);
    if (!ctx) return;
    const { room } = ctx;
    for (const seat of room.seats) {
      if (!seat.occupied) {
        seat.occupied = true;
        seat.isBot = true;
        seat.online = true;
        seat.name = `${seat.defaultName} Bot`;
      }
    }
    room.lastActivity = Date.now();
    this.broadcastRoomState(room);
  }

  updateLobbySettings(ws, payload) {
    const ctx = this._requireHostLobby(ws);
    if (!ctx) return;
    const { room } = ctx;
    if (payload.gameMode === 'simple' || payload.gameMode === 'hybrid') {
      room.settings.gameMode = payload.gameMode;
    }
    if (payload.finishMode && Object.values(C.FINISH_MODES).includes(payload.finishMode)) {
      room.settings.finishMode = payload.finishMode;
    }
    if (typeof payload.turnTimerEnabled === 'boolean') {
      room.settings.turnTimerEnabled = payload.turnTimerEnabled;
    }
    room.lastActivity = Date.now();
    this.broadcastRoomState(room);
  }

  switchSeat(ws, targetSeatIndex) {
    const info = this.socketToSession.get(ws.id);
    if (!info) return;
    const room = this.rooms.get(info.roomCode);
    if (!room || room.status !== 'lobby') return;

    const fromSeat = room.seats[info.seatIndex];
    const toSeat = room.seats[targetSeatIndex];
    if (!fromSeat || !toSeat || fromSeat.seatIndex === toSeat.seatIndex) return;
    if (toSeat.occupied && !toSeat.isBot) {
      ws.sendJson({ type: 'error', message: 'That color seat is already taken.' });
      return;
    }

    // Move player into target seat
    const playerName = fromSeat.name;
    const sessionToken = fromSeat.sessionToken;

    fromSeat.occupied = false;
    fromSeat.isBot = false;
    fromSeat.online = false;
    fromSeat.name = fromSeat.defaultName;
    fromSeat.sessionToken = null;
    fromSeat.ws = null;

    toSeat.occupied = true;
    toSeat.isBot = false;
    toSeat.online = true;
    toSeat.name = playerName;
    toSeat.sessionToken = sessionToken;
    toSeat.ws = ws;

    if (room.hostSeat === fromSeat.seatIndex) {
      room.hostSeat = toSeat.seatIndex;
    }

    this.socketToSession.set(ws.id, { roomCode: room.code, seatIndex: toSeat.seatIndex });
    ws.sendJson({
      type: 'joined',
      roomCode: room.code,
      seatIndex: toSeat.seatIndex,
      sessionToken,
    });
    this.broadcastRoomState(room);
  }

  startGame(ws, autoFillBots) {
    const ctx = this._requireHostLobby(ws);
    if (!ctx) return;
    const { room } = ctx;

    if (autoFillBots) {
      for (const seat of room.seats) {
        if (!seat.occupied) {
          seat.occupied = true;
          seat.isBot = true;
          seat.online = true;
          seat.name = `${seat.defaultName} Bot`;
        }
      }
    }

    const occupiedCount = room.seats.filter((s) => s.occupied).length;
    if (occupiedCount < 2) {
      ws.sendJson({
        type: 'error',
        message: 'At least 2 players (human or bot) are required to start.',
      });
      return;
    }

    this._initNewMatch(room);
  }

  rematch(ws) {
    const info = this.socketToSession.get(ws.id);
    if (!info) return;
    const room = this.rooms.get(info.roomCode);
    if (!room || room.hostSeat !== info.seatIndex) {
      ws.sendJson({ type: 'error', message: 'Only the host can start a rematch.' });
      return;
    }
    this._initNewMatch(room);
  }

  sendChat(ws, rawText) {
    const info = this.socketToSession.get(ws.id);
    if (!info) {
      ws.sendJson({ type: 'error', message: 'Not connected to a room.' });
      return;
    }
    const room = this.rooms.get(info.roomCode);
    if (!room) return;

    const seat = room.seats[info.seatIndex];
    if (!seat) return;

    const now = Date.now();
    if (!room.lastChatBySeat) room.lastChatBySeat = {};
    if (now - (room.lastChatBySeat[seat.seatIndex] || 0) < 450) {
      return;
    }
    room.lastChatBySeat[seat.seatIndex] = now;

    const text = String(rawText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    if (!text) return;

    const chatMsg = {
      id: crypto.randomUUID(),
      senderSeat: seat.seatIndex,
      senderName: seat.name,
      senderColor: seat.color,
      text,
      timestamp: now,
    };

    room.chatHistory.push(chatMsg);
    if (room.chatHistory.length > CHAT_HISTORY_LIMIT) {
      room.chatHistory = room.chatHistory.slice(-CHAT_HISTORY_LIMIT);
    }
    room.lastActivity = now;

    for (const s of room.seats) {
      if (s.ws && !s.ws.closed) {
        s.ws.sendJson({
          type: 'chat_message',
          roomCode: room.code,
          message: chatMsg,
        });
      }
    }
  }

  sendPing(ws) {
    const info = this.socketToSession.get(ws.id);
    if (!info) {
      ws.sendJson({ type: 'error', message: 'Not connected to a room.' });
      return;
    }
    const room = this.rooms.get(info.roomCode);
    if (!room) return;

    const seat = room.seats[info.seatIndex];
    if (!seat) return;

    const now = Date.now();
    if (!room.lastPingBySeat) room.lastPingBySeat = {};
    if (now - (room.lastPingBySeat[seat.seatIndex] || 0) < 2500) {
      ws.sendJson({ type: 'error', message: 'Wait a moment before pinging again.' });
      return;
    }
    room.lastPingBySeat[seat.seatIndex] = now;
    room.lastActivity = now;

    let targetName = null;
    if (room.status === 'playing' && room.game && room.game.phase !== 'gameover') {
      const curPlayer = room.game.players[room.game.currentPlayerIndex];
      if (curPlayer && curPlayer.id !== seat.seatIndex) {
        targetName = curPlayer.name;
      }
    }

    const ping = {
      id: crypto.randomUUID(),
      senderSeat: seat.seatIndex,
      senderName: seat.name,
      senderColor: seat.color,
      targetName,
      timestamp: now,
    };

    for (const s of room.seats) {
      if (s.ws && !s.ws.closed) {
        s.ws.sendJson({
          type: 'player_ping',
          roomCode: room.code,
          ping,
        });
      }
    }
  }

  _initNewMatch(room) {
    this._clearRoomTimers(room);
    room.status = 'playing';
    room.game = E.createInitialState({
      gameMode: room.settings.gameMode,
      finishMode: room.settings.finishMode,
      skipHandoff: true,
      playerConfigs: room.seats.map((s) => ({
        name: s.name,
        occupied: s.occupied,
        isBot: s.isBot,
      })),
    });
    room.lastActivity = Date.now();
    this._onStateChanged(room);
  }

  handleAction(ws, message) {
    const info = this.socketToSession.get(ws.id);
    if (!info) {
      ws.sendJson({ type: 'error', message: 'Not connected to a room.' });
      return;
    }
    const room = this.rooms.get(info.roomCode);
    if (!room || !room.game || room.status !== 'playing') {
      ws.sendJson({ type: 'error', message: 'Game is not active.' });
      return;
    }

    const g = room.game;
    const seatIndex = info.seatIndex;
    room.lastActivity = Date.now();
    let res = { ok: false, error: 'Unknown action' };

    // Out-of-turn / anytime actions
    if (message.type === 'call_uno') {
      res = E.callUno(g, seatIndex, Date.now());
      if (!res.ok) {
        ws.sendJson({ type: 'error', message: res.error || 'Cannot call UNO right now.' });
        return;
      }
      this.broadcastRoomState(room);
      return;
    }

    if (message.type === 'catch_uno') {
      res = E.catchUno(g, seatIndex, Number(message.targetId));
      if (!res.ok) {
        ws.sendJson({ type: 'error', message: res.error || 'Cannot catch that player right now.' });
        return;
      }
      this._recordCatch(room.seats[seatIndex]);
      this.broadcastRoomState(room);
      this._broadcastLeaderboard(room);
      return;
    }

    if (message.type === 'overload_token') {
      res = E.resolveOverloadShield(g, seatIndex, String(message.tokenId));
      if (!res.ok) {
        ws.sendJson({ type: 'error', message: res.error || 'Invalid overload piece.' });
        return;
      }
      this._onStateChanged(room);
      return;
    }

    if (g.currentPlayerIndex !== seatIndex) {
      ws.sendJson({ type: 'error', message: 'Wait for your turn.' });
      return;
    }

    switch (message.type) {
      case 'select_card':
        res = E.selectCardToPlay(g, Number(message.cardId), { skipHandoff: true });
        break;
      case 'choose_color':
        res = E.chooseWildColor(g, message.color, { skipHandoff: true });
        break;
      case 'token_action':
        res = E.executeTokenAction(g, String(message.tokenId), { skipHandoff: true });
        break;
      case 'skip_wild_move':
        res = E.skipWildMove(g, { skipHandoff: true });
        break;
      case 'cancel_pending':
        res = E.cancelPendingPlay(g);
        break;
      case 'draw_card':
        res = E.drawCardForTurn(g, true);
        break;
      case 'pass_after_draw':
        res = E.passAfterDraw(g, true);
        break;
      case 'take_pending_draw':
        res = E.resolvePendingDraw(g, { skipHandoff: true });
        break;
      case 'hand_clear_bonus':
        res = E.chooseHandClearBonus(
          g,
          String(message.choice || ''),
          message.tokenId ? String(message.tokenId) : undefined
        );
        break;
      default:
        res = { ok: false, error: `Unsupported action: ${message.type}` };
    }

    if (!res.ok) {
      ws.sendJson({ type: 'error', message: res.error || 'Invalid move.' });
      return;
    }

    this._onStateChanged(room);
  }

  _onStateChanged(room, broadcastOptions = { includeChat: false }) {
    this._clearRoomTimers(room);

    const g = room.game;
    if (!g) {
      this.broadcastRoomState(room, broadcastOptions);
      return;
    }

    if (g.phase === 'gameover') {
      room.status = 'gameover';
      room.turnDeadline = null;
      this._recordMatchResult(room);
      this.broadcastRoomState(room, broadcastOptions);
      this._broadcastLeaderboard(room);
      return;
    }

    // Pause background bot/turn timers while zero human players are online (saves free-tier CPU)
    if (!this._hasOnlineHuman(room)) {
      room.turnDeadline = null;
      return;
    }

    // Give brief window to view an unplayable draw before passing turn
    if (g.phase === 'drawn_unplayable') {
      room.turnDeadline = null;
      this.broadcastRoomState(room, broadcastOptions);
      room.drawPauseHandle = setTimeout(() => {
        if (room.game && room.game.phase === 'drawn_unplayable') {
          E.passAfterDraw(room.game, true);
          this._onStateChanged(room);
        }
      }, UNPLAYABLE_DRAW_DELAY_MS);
      return;
    }

    const activeActorIndex =
      g.phase === 'overload_shield' && g.pendingOverload
        ? g.pendingOverload.playerId
        : g.currentPlayerIndex;
    const currentSeat = room.seats[activeActorIndex];

    // Bot turn automation
    if (currentSeat && currentSeat.isBot) {
      room.turnDeadline = null;
      this.broadcastRoomState(room, broadcastOptions);
      room.botTimerHandle = setTimeout(() => this._runBotStep(room), BOT_STEP_DELAY_MS);
      return;
    }

    // Human turn timer (optional 30s countdown)
    if (room.settings.turnTimerEnabled) {
      room.turnDeadline = Date.now() + TURN_DURATION_MS;
      room.turnTimerHandle = setTimeout(() => this._handleTurnTimeout(room), TURN_DURATION_MS);
    } else {
      room.turnDeadline = null;
    }

    this.broadcastRoomState(room, broadcastOptions);
  }

  _runBotStep(room) {
    const g = room.game;
    if (!g || g.phase === 'gameover') return;

    // Handle overload shield prompt
    if (g.phase === 'overload_shield' && g.pendingOverload) {
      const ovSeat = room.seats[g.pendingOverload.playerId];
      if (!ovSeat || !ovSeat.isBot) return;
      const tok = BotAI.chooseBotOverloadToken(g, ovSeat.seatIndex);
      if (tok) {
        E.resolveOverloadShield(g, ovSeat.seatIndex, tok.id);
        this._onStateChanged(room);
      }
      return;
    }

    const actingSeatIdx = g.currentPlayerIndex;
    const seat = room.seats[actingSeatIdx];
    if (!seat || !seat.isBot) return;

    // Resolve the bot's full multi-step turn atomically in one tick to avoid
    // 2-3x intermediate WebSocket broadcasts & waits per turn.
    let guard = 0;
    let acted = false;
    while (
      g.phase !== 'gameover' &&
      g.phase !== 'drawn_unplayable' &&
      g.phase !== 'overload_shield' &&
      g.currentPlayerIndex === actingSeatIdx &&
      guard < 6
    ) {
      guard += 1;
      const player = g.players[actingSeatIdx];

      if (g.phase === 'hand_clear_bonus' && g.pendingHandClear) {
        const pick = BotAI.chooseBotHandClearBonus(g, player.id);
        E.chooseHandClearBonus(g, pick.choice, pick.tokenId);
        acted = true;
        continue;
      }

      if (g.phase === 'playing') {
        if (player.hand.length === 2 && !g.unoCalledBy[player.id] && Math.random() < 0.45) {
          E.callUno(g, player.id, Date.now());
        }
        if (g.pendingDrawCount > 0) {
          const card = BotAI.chooseBotCard(g, player);
          if (card) E.selectCardToPlay(g, card.id, { skipHandoff: true, noSnapshot: true });
          else E.resolvePendingDraw(g, { skipHandoff: true });
        } else {
          const card = BotAI.chooseBotCard(g, player);
          if (card) E.selectCardToPlay(g, card.id, { skipHandoff: true, noSnapshot: true });
          else E.drawCardForTurn(g, true);
        }
        acted = true;
        continue;
      }

      if (g.phase === 'drawn_decision') {
        if (g.drawnCardId) {
          E.selectCardToPlay(g, g.drawnCardId, { skipHandoff: true, noSnapshot: true });
        } else {
          E.passAfterDraw(g, true);
        }
        acted = true;
        continue;
      }

      if (g.phase === 'choose_color') {
        const color = BotAI.pickBestWildColor(g, player);
        E.chooseWildColor(g, color, { skipHandoff: true });
        acted = true;
        continue;
      }

      if (g.phase === 'choose_action' && g.pendingPlay) {
        const step = g.pendingPlay.step;
        if (step === 'move_token' || step === 'wild_move_optional') {
          const tok = BotAI.chooseBotMoveToken(g, player.id, g.pendingPlay.steps);
          if (tok) E.executeTokenAction(g, tok.id, { skipHandoff: true });
          else if (step === 'wild_move_optional') E.skipWildMove(g, { skipHandoff: true });
          else break;
        } else if (step === 'swap_select_own') {
          const pair = BotAI.chooseBotZeroSwap(g, player.id);
          if (pair) E.executeTokenAction(g, pair.ownToken.id, { skipHandoff: true });
          else break;
        } else if (step === 'swap_select_opponent') {
          const pair = BotAI.chooseBotZeroSwap(g, player.id);
          if (pair) E.executeTokenAction(g, pair.oppToken.id, { skipHandoff: true });
          else break;
        } else if (step === 'wild4_damage') {
          const target = BotAI.chooseBotWild4Target(g, player.id);
          if (target) E.executeTokenAction(g, target.id, { skipHandoff: true });
          else break;
        } else {
          break;
        }
        acted = true;
        continue;
      }

      break;
    }

    if (acted) {
      this._onStateChanged(room);
    }
  }

  _handleTurnTimeout(room) {
    const g = room.game;
    if (!g || g.phase === 'gameover') return;

    // Auto-resolve overload shield selection if timed out
    if (g.phase === 'overload_shield' && g.pendingOverload) {
      const tok = BotAI.chooseBotOverloadToken(g, g.pendingOverload.playerId);
      if (tok) {
        E.resolveOverloadShield(g, g.pendingOverload.playerId, tok.id);
      }
      this._onStateChanged(room);
      return;
    }

    const player = E.getCurrentPlayer(g);

    // Auto-resolve Hand Clear bonus if timed out
    if (g.phase === 'hand_clear_bonus' && g.pendingHandClear) {
      const pick = BotAI.chooseBotHandClearBonus(g, player.id);
      E.chooseHandClearBonus(g, pick.choice, pick.tokenId);
      this._onStateChanged(room);
      return;
    }

    // If mid-selection when timer expires, auto-resolve gracefully so turn finishes
    if (g.phase === 'choose_color') {
      E.chooseWildColor(g, player.color, { skipHandoff: true });
    }
    if (g.phase === 'choose_action' && g.pendingPlay) {
      const step = g.pendingPlay.step;
      if (step === 'move_token') {
        const tok = BotAI.chooseBotMoveToken(g, player.id, g.pendingPlay.steps);
        if (tok) E.executeTokenAction(g, tok.id, { skipHandoff: true });
      } else if (step === 'wild_move_optional') {
        E.skipWildMove(g, { skipHandoff: true });
      } else if (step === 'swap_select_own' || step === 'swap_select_opponent') {
        const pair = BotAI.chooseBotZeroSwap(g, player.id);
        if (pair) {
          if (g.pendingPlay.step === 'swap_select_own') {
            E.executeTokenAction(g, pair.ownToken.id, { skipHandoff: true });
          }
          if (g.phase === 'choose_action' && g.pendingPlay && g.pendingPlay.step === 'swap_select_opponent') {
            E.executeTokenAction(g, pair.oppToken.id, { skipHandoff: true });
          }
        }
      } else if (step === 'wild4_damage') {
        const target = BotAI.chooseBotWild4Target(g, player.id);
        if (target) E.executeTokenAction(g, target.id, { skipHandoff: true });
      }
      // Check if turn successfully resolved
      if (g.currentPlayerIndex === player.id && g.phase !== 'gameover' && g.phase !== 'overload_shield' && g.phase !== 'hand_clear_bonus') {
        // Fallback: cancel if allowed and pass
        E.cancelPendingPlay(g);
      }
    }

    // If still same player's turn (playing or drawn_decision), auto-resolve draw chain or auto-draw and pass
    if (g.currentPlayerIndex === player.id && g.phase !== 'gameover') {
      if (g.phase === 'playing' && g.pendingDrawCount > 0) {
        E.resolvePendingDraw(g, { skipHandoff: true });
      } else if (g.phase === 'playing') {
        const drawn = E.drawCardForTurn(g, true);
        if (drawn.ok && (g.phase === 'drawn_decision' || g.phase === 'drawn_unplayable')) {
          E.passAfterDraw(g, true);
        }
      } else if (g.phase === 'drawn_decision') {
        E.passAfterDraw(g, true);
      }
      if (g.phase === 'playing') {
        g.lastMove = {
          playerId: player.id,
          playerName: player.name,
          playerColor: player.color,
          card: null,
          summary: 'ran out of time',
        };
        g.logs.unshift({
          turn: g.turnCount,
          color: player.color,
          text: `${player.name} ran out of time and passed.`,
        });
      }
    }

    this._onStateChanged(room);
  }

  _clearRoomTimers(room) {
    if (room.turnTimerHandle) {
      clearTimeout(room.turnTimerHandle);
      room.turnTimerHandle = null;
    }
    if (room.botTimerHandle) {
      clearTimeout(room.botTimerHandle);
      room.botTimerHandle = null;
    }
    if (room.drawPauseHandle) {
      clearTimeout(room.drawPauseHandle);
      room.drawPauseHandle = null;
    }
  }

  _buildSharedState(room, options = {}) {
    const { includeChat = false } = options;
    const seatsPublic = room.seats.map((s) => ({
      seatIndex: s.seatIndex,
      color: s.color,
      name: s.name,
      occupied: s.occupied,
      isBot: s.isBot,
      online: s.online,
    }));

    const base = {
      type: 'state',
      roomCode: room.code,
      hostSeat: room.hostSeat,
      mySeat: 0,
      status: room.status,
      settings: room.settings,
      seats: seatsPublic,
      turnDeadline: room.turnDeadline,
      serverNow: Date.now(),
    };
    if (includeChat) {
      base.chatHistory = room.chatHistory.slice(-CHAT_HISTORY_LIMIT);
    }

    if (!room.game) {
      return { base, gamePublic: null, catchableIds: [] };
    }

    const g = room.game;
    const catchableIds = E.getCatchablePlayerIds(g);
    const gamePublic = {
      players: g.players.map((p, idx) => ({
        id: p.id,
        color: p.color,
        name: p.name,
        occupied: p.occupied !== false,
        isBot: p.isBot,
        online: room.seats[idx].online,
        cardCount: p.hand.length,
        tokens: p.tokens,
        ownColorCombo: p.ownColorCombo,
      })),
      deckCount: g.deck.length,
      discardCount: g.discardPile.length,
      burnCount: g.burnPile ? g.burnPile.length : 0,
      topDiscard: E.getTopDiscard(g),
      recentDiscards: g.discardPile.slice(-4),
      gameMode: g.gameMode || 'hybrid',
      activeColor: g.activeColor,
      currentPlayerIndex: g.currentPlayerIndex,
      turnDirection: g.turnDirection,
      reverseMoveTurnsLeft: g.reverseMoveTurnsLeft,
      comboStreak: g.comboStreak,
      pendingDrawCount: g.pendingDrawCount || 0,
      pendingDrawTier: g.pendingDrawTier || null,
      unoCalledBy: g.unoCalledBy ? { ...g.unoCalledBy } : {},
      unoPenaltyApplied: g.unoPenaltyApplied ? { ...g.unoPenaltyApplied } : {},
      catchablePlayerIds: catchableIds,
      unoWindow: g.unoWindow ? { playerId: g.unoWindow.playerId, expiresAt: g.unoWindow.expiresAt } : null,
      pendingOverload: g.pendingOverload
        ? {
            playerId: g.pendingOverload.playerId,
            handCount: g.pendingOverload.handCount,
            tokenIds: E.getActiveBoardTokens(g.players[g.pendingOverload.playerId]).map((t) => t.id),
          }
        : null,
      pendingHandClear: g.pendingHandClear
        ? {
            playerId: g.pendingHandClear.playerId,
            step: g.pendingHandClear.step,
            ...E.getHandClearOptions(g, g.pendingHandClear.playerId),
          }
        : null,
      lastOverloadEvent: g.lastOverloadEvent || null,
      lastUnoEvent: g.lastUnoEvent || null,
      finishMode: g.finishMode,
      turnCount: g.turnCount,
      startedAt: g.startedAt,
      phase: g.phase,
      winnerId: g.winnerId,
      lastMove: g.lastMove || null,
      logs: g.logs.slice(0, 25),
      pendingPlay: g.pendingPlay
        ? {
            card: g.pendingPlay.card,
            playerId: g.pendingPlay.playerId,
            step: g.pendingPlay.step,
            steps: g.pendingPlay.steps || null,
            chosenColor: g.pendingPlay.chosenColor || null,
            ownTokenId: g.pendingPlay.ownTokenId || null,
            canCancel: Boolean(g.pendingPlay.canCancel),
          }
        : null,
    };

    return { base, gamePublic, catchableIds };
  }

  _finalizeSeatView(room, shared, seatIndex) {
    const { base, gamePublic, catchableIds } = shared;
    const out = { ...base, mySeat: seatIndex };
    if (!gamePublic || !room.game) return out;

    const g = room.game;
    const isMyTurn = g.currentPlayerIndex === seatIndex;
    const myPlayer = g.players[seatIndex];
    const playableCardIds =
      isMyTurn && (g.phase === 'playing' || g.phase === 'drawn_decision')
        ? g.phase === 'drawn_decision'
          ? g.drawnCardId
            ? [g.drawnCardId]
            : []
          : E.getPlayableCards(g, seatIndex).map((c) => c.id)
        : [];

    out.game = {
      ...gamePublic,
      catchablePlayerIds:
        catchableIds.length > 0 ? catchableIds.filter((id) => id !== seatIndex) : [],
      // Private to this socket seat ONLY
      myHand: myPlayer ? myPlayer.hand : [],
      playableCardIds,
      drawnCardId: isMyTurn ? g.drawnCardId : null,
    };
    return out;
  }

  /**
   * Build a strictly sanitized view of the room for a specific seat.
   * Only emits `myHand` for `seatIndex`; never leaks deck order or other players' hands.
   */
  sanitizeStateForSeat(room, seatIndex, options = {}) {
    const shared = this._buildSharedState(room, options);
    return this._finalizeSeatView(room, shared, seatIndex);
  }

  broadcastRoomState(room, options = { includeChat: false }) {
    let shared = null;
    for (const seat of room.seats) {
      if (seat.ws && !seat.ws.closed) {
        if (!shared) shared = this._buildSharedState(room, options);
        seat.ws.sendJson(this._finalizeSeatView(room, shared, seat.seatIndex));
      }
    }
  }

  _gcOldRooms() {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      const anyOnline = this._hasOnlineHuman(room);
      const ttl = room.status === 'gameover' ? GAMEOVER_IDLE_TTL_MS : ROOM_IDLE_TTL_MS;
      if (!anyOnline && now - room.lastActivity > ttl) {
        this._clearRoomTimers(room);
        this.rooms.delete(code);
      }
    }
  }

  shutdown() {
    clearInterval(this._gcInterval);
    for (const room of this.rooms.values()) {
      this._clearRoomTimers(room);
    }
  }
}

module.exports = { RoomManager, TURN_DURATION_MS };
