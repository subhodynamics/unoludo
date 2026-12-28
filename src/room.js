import { DurableObject } from 'cloudflare:workers';
import C from '../js/constants.js';
import E from '../js/engine.js';
import BotAI from '../lib/bot-ai.js';

const CHAT_HISTORY_LIMIT = 40;
const MAX_WS_MESSAGE_BYTES = 16 * 1024;
const TURN_TIMEOUT_MS = 30 * 1000;
const ROOM_IDLE_TTL_MS = 12 * 60 * 60 * 1000;
const LOBBY_CONTROL_COOLDOWN_MS = 150;
const BOT_GLOBAL_CHAT_COOLDOWN_MS = 10000;
const BOT_SEAT_CHAT_COOLDOWN_MS = 24000;

const BOT_CHAT_LINES = {
  got_hit: ['Ouch!', 'Nooo my piece', 'Really?!', 'Alright, fair play'],
  landed_hit: ['Gotcha!', 'Back to base!', 'Sorry not sorry', 'Boom!'],
  stacked_draw: ['Pass it on!', 'Have fun with those', 'Oof, keep it moving'],
  caught_uno: ['Caught you!', 'Forgot UNO!', 'Too slow!'],
  was_caught: ['Oops...', 'Forgot to hit UNO!', 'Welp'],
  won: ['GG!', 'What a game!', 'Good match everyone'],
};

function logRoom(level, event, details = {}) {
  const entry = JSON.stringify({
    level,
    event,
    ts: Date.now(),
    ...details,
  });
  if (level === 'error') console.error(entry);
  else if (level === 'warn') console.warn(entry);
  else console.log(entry);
}

function cleanName(rawName, fallback = 'Player') {
  const cleaned = String(rawName || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return cleaned || fallback;
}

function normalizeRoomCode(rawCode) {
  return String(rawCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
}

function sendJson(ws, data) {
  if (!ws) return;
  try {
    ws.send(JSON.stringify(data));
  } catch {
    // ignore closed/broken socket send errors
  }
}

function sendError(ws, message) {
  sendJson(ws, {
    type: 'error',
    payload: { message },
    message,
  });
}

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.ctx.blockConcurrencyWhile(async () => {
      this._initSchema();
      this._loadRoom();
    });
  }

  _initSchema() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS room_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        state_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
  }

  _loadRoom() {
    const rows = this.ctx.storage.sql
      .exec('SELECT state_json FROM room_state WHERE id = 1')
      .toArray();
    if (rows.length > 0 && rows[0]?.state_json) {
      try {
        this.room = JSON.parse(rows[0].state_json);
      } catch (err) {
        logRoom('error', 'room_state_corrupt_json', {
          message: err instanceof Error ? err.message : String(err),
        });
        this.room = null;
      }
    }
  }

  async _scheduleNextAlarm(nowMs) {
    try {
      if (!this.room) {
        await this.ctx.storage.deleteAlarm();
        return;
      }
      const candidates = [Number(this.room.lastActivity || nowMs) + ROOM_IDLE_TTL_MS];
      if (this.room.status === 'playing' && this._hasOnlineHuman()) {
        if (typeof this.room.botNextActionAt === 'number' && this.room.botNextActionAt > 0) {
          candidates.push(Math.max(nowMs + 15, this.room.botNextActionAt));
        } else if (this.room.botContinuePending) {
          candidates.push(nowMs + 50);
        }
        if (this.room.botUnoAction && typeof this.room.botUnoAction.executeAt === 'number') {
          candidates.push(Math.max(nowMs + 15, this.room.botUnoAction.executeAt));
        }
      }
      if (
        this.room.status === 'playing' &&
        typeof this.room.turnDeadline === 'number' &&
        this.room.turnDeadline > 0
      ) {
        candidates.push(this.room.turnDeadline);
      }
      const nextAt = Math.min(...candidates);
      await this.ctx.storage.setAlarm(nextAt);
    } catch (err) {
      logRoom('warn', 'schedule_alarm_failed', {
        roomCode: this.room?.code,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  _persistRoom(nowMs) {
    if (!this.room) {
      this._clearStoredRoom();
      return;
    }

    const anyHuman = this.room.seats.some((s) => s.occupied && !s.isBot);
    const onlineHuman = this._hasOnlineHuman();
    if (!anyHuman || (this.room.status === 'gameover' && !onlineHuman)) {
      this._clearStoredRoom();
      return;
    }

    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO room_state (id, state_json, updated_at) VALUES (1, ?, ?)',
      JSON.stringify(this.room),
      nowMs
    );
    const alarmPromise = this._scheduleNextAlarm(nowMs);
    this.ctx.waitUntil?.(alarmPromise);
  }

  _clearStoredRoom() {
    this.ctx.storage.sql.exec('DELETE FROM room_state WHERE id = 1');
    const clearPromise = this.ctx.storage.deleteAlarm().catch(() => {});
    this.ctx.waitUntil?.(clearPromise);
  }

  _getSocketMapBySeat() {
    const map = new Map();
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() || {};
      if (typeof att.seatIndex === 'number') {
        map.set(att.seatIndex, ws);
      }
    }
    return map;
  }

  _syncOnlineFlags() {
    if (!this.room) return;
    const bySeat = this._getSocketMapBySeat();
    for (const seat of this.room.seats) {
      if (seat.isBot) {
        seat.online = seat.occupied;
      } else {
        seat.online = seat.occupied && bySeat.has(seat.seatIndex);
      }
    }
  }

  _hasOnlineHuman() {
    if (!this.room) return false;
    const bySeat = this._getSocketMapBySeat();
    return this.room.seats.some((s) => s.occupied && !s.isBot && bySeat.has(s.seatIndex));
  }

  _createRoomRecord(roomCode, hostName, hostPlayerId, nowMs) {
    const cleanHost = cleanName(hostName, 'Player 1');
    const seats = C.PLAYERS.map((p, idx) => ({
      seatIndex: idx,
      color: p.color,
      defaultName: p.name,
      name: idx === 0 ? cleanHost : p.name,
      occupied: idx === 0,
      isBot: false,
      online: idx === 0,
      playerId: idx === 0 ? hostPlayerId : null,
      sessionToken: idx === 0 ? crypto.randomUUID().replace(/-/g, '') : null,
    }));

    return {
      code: roomCode,
      hostSeat: 0,
      status: 'lobby',
      settings: {
        gameMode: 'simple',
        finishMode: C.FINISH_MODES.BOUNCE,
        turnTimerEnabled: false,
      },
      seats,
      chatHistory: [],
      lastChatBySeat: {},
      lastPingBySeat: {},
      lastLobbyActionBySeat: {},
      turnDeadline: null,
      turnTimerKey: null,
      botContinuePending: false,
      botNextActionAt: null,
      botUnoAction: null,
      lastBotChatAt: 0,
      lastBotChatBySeat: {},
      game: null,
      lastActivity: nowMs,
    };
  }

  _syncTurnTimer(nowMs) {
    const room = this.room;
    if (!room) return;
    const g = room.game;
    if (
      room.status !== 'playing' ||
      !g ||
      g.phase === 'gameover' ||
      !room.settings?.turnTimerEnabled
    ) {
      room.turnDeadline = null;
      room.turnTimerKey = null;
      return;
    }

    const actorIdx =
      g.phase === 'overload_shield' && g.pendingOverload
        ? g.pendingOverload.playerId
        : g.currentPlayerIndex;
    const actorSeat = room.seats[actorIdx];
    if (!actorSeat || actorSeat.isBot) {
      room.turnDeadline = null;
      room.turnTimerKey = null;
      return;
    }

    const timerKey = `${g.startedAt}:${g.turnCount}:${
      g.phase === 'overload_shield' ? 'ov' : 'turn'
    }:${actorIdx}`;
    if (room.turnTimerKey !== timerKey || typeof room.turnDeadline !== 'number') {
      room.turnTimerKey = timerKey;
      room.turnDeadline = nowMs + TURN_TIMEOUT_MS;
    }
  }

  sanitizeStateForPlayer(room, seatIndex, options = {}) {
    const { includeChat = false, nowMs = Date.now() } = options;
    const seatsPublic = room.seats.map((s) => ({
      seatIndex: s.seatIndex,
      color: s.color,
      name: s.name,
      occupied: s.occupied,
      isBot: s.isBot,
      online: s.online,
    }));

    const out = {
      type: 'state_update',
      roomCode: room.code,
      hostSeat: room.hostSeat,
      mySeat: seatIndex,
      status: room.status,
      settings: room.settings,
      seats: seatsPublic,
      turnDeadline: room.turnDeadline ?? null,
      serverNow: nowMs,
    };

    if (includeChat) {
      out.chatHistory = (room.chatHistory || []).slice(-CHAT_HISTORY_LIMIT);
    }

    if (!room.game) {
      return out;
    }

    const g = room.game;
    const catchableIds = E.getCatchablePlayerIds(g);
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

    const deadlineTs = g.unoWindow
      ? (g.unoWindow.unoDeadlineTs ?? g.unoWindow.expiresAt)
      : null;

    out.game = {
      players: g.players.map((p, idx) => ({
        id: p.id,
        color: p.color,
        name: p.name,
        occupied: p.occupied !== false,
        isBot: p.isBot,
        online: room.seats[idx]?.online ?? false,
        cardCount: p.hand.length,
        tokens: p.tokens,
        ownColorCombo: p.ownColorCombo,
      })),
      deckCount: g.deck.length,
      discardCount: g.discardPile.length,
      burnCount: g.burnPile ? g.burnPile.length : 0,
      topDiscard: E.getTopDiscard(g),
      recentDiscards: g.discardPile.slice(-4),
      gameMode: g.gameMode || 'simple',
      activeColor: g.activeColor,
      currentPlayerIndex: g.currentPlayerIndex,
      turnDirection: g.turnDirection,
      reverseMoveTurnsLeft: g.reverseMoveTurnsLeft,
      comboStreak: g.comboStreak,
      pendingDrawCount: g.pendingDrawCount || 0,
      pendingDrawTier: g.pendingDrawTier || null,
      unoCalledBy: g.unoCalledBy ? { ...g.unoCalledBy } : {},
      unoPenaltyApplied: g.unoPenaltyApplied ? { ...g.unoPenaltyApplied } : {},
      catchablePlayerIds:
        catchableIds.length > 0 ? catchableIds.filter((id) => id !== seatIndex) : [],
      unoWindow: g.unoWindow
        ? {
            playerId: g.unoWindow.playerId,
            expiresAt: deadlineTs,
            unoDeadlineTs: deadlineTs,
          }
        : null,
      pendingOverload: g.pendingOverload
        ? {
            playerId: g.pendingOverload.playerId,
            handCount: g.pendingOverload.handCount,
            tokenIds: E.getActiveBoardTokens(g.players[g.pendingOverload.playerId]).map(
              (t) => t.id
            ),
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
      myHand: myPlayer ? myPlayer.hand : [],
      playableCardIds,
      drawnCardId: isMyTurn ? g.drawnCardId : null,
    };

    return out;
  }

  _broadcastState(options = {}) {
    if (!this.room) return;
    this._syncOnlineFlags();
    const { includeChat = false, nowMs = Date.now() } = options;
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() || {};
      if (typeof att.seatIndex !== 'number') continue;
      const view = this.sanitizeStateForPlayer(this.room, att.seatIndex, {
        includeChat,
        nowMs,
      });
      sendJson(ws, { type: 'state_update', payload: view });
    }
  }

  _broadcastRaw(messageObj) {
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() || {};
      if (typeof att.seatIndex === 'number') {
        sendJson(ws, messageObj);
      }
    }
  }

  _assignBotToSeat(seat) {
    if (!this.room || !seat) return;
    const otherNames = this.room.seats
      .filter((s) => s.seatIndex !== seat.seatIndex && s.occupied)
      .map((s) => s.name);
    const identity = BotAI.assignBotIdentity(otherNames, `${seat.defaultName} Bot`);
    seat.occupied = true;
    seat.isBot = true;
    seat.online = true;
    seat.name = identity.name;
    seat.botArchetype = identity.archetype;
  }

  _clearBotFromSeat(seat) {
    if (!seat) return;
    seat.occupied = false;
    seat.isBot = false;
    seat.online = false;
    seat.name = seat.defaultName;
    seat.botArchetype = null;
  }

  _getSeatBotProfile(seatIdx) {
    const seat = this.room?.seats?.[seatIdx];
    return BotAI.resolveProfile({ archetype: seat?.botArchetype });
  }

  _maybeBotChat(seat, eventKind, nowMs, baseChanceMultiplier = 1) {
    const room = this.room;
    if (!room || !seat || !seat.isBot || !this._hasOnlineHuman()) return;
    const lines = BOT_CHAT_LINES[eventKind];
    if (!lines || lines.length === 0) return;

    const lastGlobal = Number(room.lastBotChatAt || 0);
    if (nowMs - lastGlobal < BOT_GLOBAL_CHAT_COOLDOWN_MS) return;
    const lastBySeat = Number(room.lastBotChatBySeat?.[seat.seatIndex] || 0);
    if (nowMs - lastBySeat < BOT_SEAT_CHAT_COOLDOWN_MS) return;

    const profile = this._getSeatBotProfile(seat.seatIndex);
    const chance = (profile.chatRate || 0.18) * baseChanceMultiplier;
    if (Math.random() >= chance) return;

    const text = lines[Math.floor(Math.random() * lines.length)];
    const chatMsg = {
      id: crypto.randomUUID(),
      senderSeat: seat.seatIndex,
      senderName: seat.name,
      senderColor: seat.color,
      text,
      timestamp: nowMs,
    };
    room.lastBotChatAt = nowMs;
    room.lastBotChatBySeat = room.lastBotChatBySeat || {};
    room.lastBotChatBySeat[seat.seatIndex] = nowMs;
    room.chatHistory = [...(room.chatHistory || []), chatMsg].slice(-CHAT_HISTORY_LIMIT);
    this._broadcastRaw({
      type: 'chat_message',
      roomCode: room.code,
      message: chatMsg,
    });
  }

  _maybeReactToMoveSummary(actorSeatIdx, prevLastSummary, nowMs) {
    const room = this.room;
    const g = room?.game;
    if (!room || !g || !g.lastMove) return;
    const summary = g.lastMove.summary || '';
    if (!summary || summary === prevLastSummary) return;

    const actorSeat = room.seats[actorSeatIdx];
    const hitOrSent = summary.includes('hit ') || summary.includes('sent ');
    if (hitOrSent) {
      if (actorSeat?.isBot) {
        this._maybeBotChat(actorSeat, 'landed_hit', nowMs, 1.0);
      } else {
        // Check if a bot victim is in the room to react briefly
        const victim = room.seats.find(
          (s) => s.occupied && s.isBot && s.seatIndex !== actorSeatIdx && summary.includes(s.name)
        );
        if (victim) {
          this._maybeBotChat(victim, 'got_hit', nowMs, 1.15);
        }
      }
      return;
    }

    if (actorSeat?.isBot && (summary.includes('+4') || summary.includes('+2')) && (g.pendingDrawCount || 0) >= 4) {
      this._maybeBotChat(actorSeat, 'stacked_draw', nowMs, 1.1);
    }
  }

  _stepAutomatedActor(g, seatIdx, nowMs) {
    const player = g.players[seatIdx];
    if (!player) return false;
    const profile = this._getSeatBotProfile(seatIdx);
    const prevSummary = g.lastMove?.summary || '';

    if (g.phase === 'hand_clear_bonus' && g.pendingHandClear) {
      const pick = BotAI.chooseBotHandClearBonus(g, player.id, profile);
      E.chooseHandClearBonus(g, pick.choice, pick.tokenId, nowMs);
      this._maybeReactToMoveSummary(seatIdx, prevSummary, nowMs);
      return true;
    }

    if (g.phase === 'playing') {
      const card = BotAI.chooseBotCard(g, player, profile);
      if (card && player.hand.length === 2 && !g.unoCalledBy[player.id]) {
        if (Math.random() < (profile.unoPreArmChance ?? 0.5)) {
          E.callUno(g, player.id, nowMs);
        }
      }
      if (g.pendingDrawCount > 0) {
        if (card) E.selectCardToPlay(g, card.id, { skipHandoff: true, noSnapshot: true, nowMs });
        else E.resolvePendingDraw(g, { skipHandoff: true, nowMs });
      } else {
        if (card) E.selectCardToPlay(g, card.id, { skipHandoff: true, noSnapshot: true, nowMs });
        else E.drawCardForTurn(g, true, nowMs);
      }
      this._maybeReactToMoveSummary(seatIdx, prevSummary, nowMs);
      return true;
    }

    if (g.phase === 'drawn_decision') {
      if (g.drawnCardId) {
        if (player.hand.length === 2 && !g.unoCalledBy[player.id] && Math.random() < (profile.unoPreArmChance ?? 0.5)) {
          E.callUno(g, player.id, nowMs);
        }
        E.selectCardToPlay(g, g.drawnCardId, { skipHandoff: true, noSnapshot: true, nowMs });
      } else {
        E.passAfterDraw(g, true, nowMs);
      }
      this._maybeReactToMoveSummary(seatIdx, prevSummary, nowMs);
      return true;
    }

    if (g.phase === 'choose_color') {
      const color = BotAI.pickBestWildColor(g, player, profile);
      E.chooseWildColor(g, color, { skipHandoff: true, nowMs });
      this._maybeReactToMoveSummary(seatIdx, prevSummary, nowMs);
      return true;
    }

    if (g.phase === 'choose_action' && g.pendingPlay) {
      const step = g.pendingPlay.step;
      if (step === 'move_token' || step === 'wild_move_optional') {
        const tok = BotAI.chooseBotMoveToken(g, player.id, g.pendingPlay.steps, profile);
        if (tok) E.executeTokenAction(g, tok.id, { skipHandoff: true, nowMs });
        else if (step === 'wild_move_optional') E.skipWildMove(g, { skipHandoff: true, nowMs });
        else return false;
      } else if (step === 'swap_select_own') {
        const pair = BotAI.chooseBotZeroSwap(g, player.id, profile);
        if (pair) E.executeTokenAction(g, pair.ownToken.id, { skipHandoff: true, nowMs });
        else return false;
      } else if (step === 'swap_select_opponent') {
        const pair = BotAI.chooseBotZeroSwap(g, player.id, profile);
        if (pair) E.executeTokenAction(g, pair.oppToken.id, { skipHandoff: true, nowMs });
        else return false;
      } else if (step === 'wild4_damage') {
        const target = BotAI.chooseBotWild4Target(g, player.id, profile);
        if (target) E.executeTokenAction(g, target.id, { skipHandoff: true, nowMs });
        else return false;
      } else {
        return false;
      }
      this._maybeReactToMoveSummary(seatIdx, prevSummary, nowMs);
      return true;
    }

    return false;
  }

  _scheduleBotUnoReactions(nowMs) {
    const room = this.room;
    const g = room?.game;
    if (!room || !g || g.phase === 'gameover' || !g.unoWindow) {
      if (room) room.botUnoAction = null;
      return;
    }

    const targetId = g.unoWindow.playerId;
    const expiresAt = g.unoWindow.unoDeadlineTs ?? g.unoWindow.expiresAt;
    if (
      room.botUnoAction &&
      room.botUnoAction.targetId === targetId &&
      room.botUnoAction.unoExpiresAt === expiresAt
    ) {
      return;
    }

    const targetSeat = room.seats[targetId];
    if (!targetSeat || !targetSeat.occupied) {
      room.botUnoAction = null;
      return;
    }

    if (targetSeat.isBot) {
      const profile = this._getSeatBotProfile(targetId);
      if (Math.random() < (profile.unoRememberChance ?? 0.78)) {
        const delay = BotAI.randomBetween(
          profile.unoReactionMinMs ?? 1200,
          profile.unoReactionMaxMs ?? 2700
        );
        room.botUnoAction = {
          kind: 'call_uno',
          botId: targetId,
          targetId,
          unoExpiresAt: expiresAt,
          executeAt: nowMs + delay,
        };
        return;
      }
      // Bot forgot UNO! Give human first crack, or another bot catches late
      const otherBots = room.seats.filter((s) => s.occupied && s.isBot && s.seatIndex !== targetId);
      if (otherBots.length > 0) {
        const catcher = otherBots[Math.floor(Math.random() * otherBots.length)];
        const catcherProfile = this._getSeatBotProfile(catcher.seatIndex);
        if (Math.random() < (catcherProfile.catchChance ?? 0.65)) {
          room.botUnoAction = {
            kind: 'catch_uno',
            botId: catcher.seatIndex,
            targetId,
            unoExpiresAt: expiresAt,
            executeAt: nowMs + BotAI.randomBetween(2800, 4400),
          };
          return;
        }
      }
      room.botUnoAction = null;
      return;
    }

    // Human dropped to 1 card without pre-arming UNO: let a bot potentially catch after a fair reaction window
    const botSeats = room.seats.filter((s) => s.occupied && s.isBot);
    if (botSeats.length === 0) {
      room.botUnoAction = null;
      return;
    }
    const catcher = botSeats[Math.floor(Math.random() * botSeats.length)];
    const profile = this._getSeatBotProfile(catcher.seatIndex);
    if (Math.random() < (profile.catchChance ?? 0.65)) {
      const delay = BotAI.randomBetween(
        profile.catchDelayMinMs ?? 1800,
        profile.catchDelayMaxMs ?? 3500
      );
      room.botUnoAction = {
        kind: 'catch_uno',
        botId: catcher.seatIndex,
        targetId,
        unoExpiresAt: expiresAt,
        executeAt: nowMs + delay,
      };
    } else {
      room.botUnoAction = null;
    }
  }

  _stepSingleAutomatedAction(nowMs) {
    const room = this.room;
    const g = room?.game;
    if (!room || !g || g.phase === 'gameover') return false;

    let stepped = false;
    if (g.phase === 'drawn_unplayable') {
      E.passAfterDraw(g, true, nowMs);
      stepped = true;
    } else if (g.phase === 'overload_shield' && g.pendingOverload) {
      const ovSeat = room.seats[g.pendingOverload.playerId];
      if (ovSeat && ovSeat.isBot) {
        const tok = BotAI.chooseBotOverloadToken(g, ovSeat.seatIndex);
        if (tok) {
          E.resolveOverloadShield(g, ovSeat.seatIndex, tok.id, nowMs);
          stepped = true;
        }
      }
    } else {
      const actingSeatIdx = g.currentPlayerIndex;
      const seat = room.seats[actingSeatIdx];
      if (seat && seat.isBot) {
        stepped = this._stepAutomatedActor(g, actingSeatIdx, nowMs);
      }
    }

    if (g.phase === 'gameover') {
      room.status = 'gameover';
      room.botNextActionAt = null;
      room.botContinuePending = false;
      room.botUnoAction = null;
      room.turnDeadline = null;
      room.turnTimerKey = null;
      if (g.winnerId !== null) {
        const winnerSeat = room.seats[g.winnerId];
        if (winnerSeat?.isBot) {
          this._maybeBotChat(winnerSeat, 'won', nowMs, 2.5);
        }
      }
    }

    return stepped;
  }

  _runAutomatedTurns(nowMs) {
    const room = this.room;
    const g = room?.game;
    if (!room || !g || g.phase === 'gameover') {
      if (room) {
        if (g?.phase === 'gameover') room.status = 'gameover';
        room.botContinuePending = false;
        room.botNextActionAt = null;
        room.botUnoAction = null;
      }
      return;
    }

    this._scheduleBotUnoReactions(nowMs);

    let delayMs = null;
    if (g.phase === 'drawn_unplayable') {
      delayMs = BotAI.randomBetween(550, 820);
    } else if (g.phase === 'overload_shield' && g.pendingOverload) {
      const ovSeat = room.seats[g.pendingOverload.playerId];
      if (ovSeat && ovSeat.isBot) {
        const profile = this._getSeatBotProfile(ovSeat.seatIndex);
        delayMs = BotAI.randomBetween(profile.subStepMinMs ?? 450, profile.subStepMaxMs ?? 760);
      }
    } else {
      const actingSeatIdx = g.currentPlayerIndex;
      const seat = room.seats[actingSeatIdx];
      if (seat && seat.isBot) {
        const player = g.players[actingSeatIdx];
        const profile = this._getSeatBotProfile(actingSeatIdx);
        if (g.phase === 'playing') {
          if (player && player.hand.length === 1) {
            delayMs = BotAI.randomBetween(480, 760);
          } else if ((g.pendingDrawCount || 0) > 0) {
            delayMs = BotAI.randomBetween(850, 1300);
          } else if (player && E.getPlayableCards(g, player.id).length <= 1) {
            delayMs = BotAI.randomBetween(580, 960);
          } else {
            delayMs = BotAI.randomBetween(profile.thinkMinMs ?? 750, profile.thinkMaxMs ?? 1350);
          }
        } else if (g.phase === 'drawn_decision') {
          delayMs = BotAI.randomBetween(620, 980);
        } else if (g.phase === 'hand_clear_bonus') {
          delayMs = BotAI.randomBetween(600, 920);
        } else {
          delayMs = BotAI.randomBetween(profile.subStepMinMs ?? 440, profile.subStepMaxMs ?? 760);
        }
      }
    }

    if (delayMs !== null) {
      room.botNextActionAt = nowMs + delayMs;
      room.botContinuePending = true;
    } else {
      room.botNextActionAt = null;
      room.botContinuePending = false;
    }

    this._syncTurnTimer(nowMs);
  }

  _forceTimeoutTurn(nowMs) {
    const room = this.room;
    const g = room?.game;
    if (!room || !g || g.phase === 'gameover') return;

    if (g.phase === 'overload_shield' && g.pendingOverload) {
      const ovIdx = g.pendingOverload.playerId;
      const tok = BotAI.chooseBotOverloadToken(g, ovIdx);
      if (tok) {
        E.resolveOverloadShield(g, ovIdx, tok.id, nowMs);
      }
      return;
    }

    const seatIdx = g.currentPlayerIndex;
    let guard = 0;
    while (g.phase !== 'gameover' && g.currentPlayerIndex === seatIdx && guard < 8) {
      guard += 1;
      if (g.phase === 'drawn_unplayable') {
        E.passAfterDraw(g, true, nowMs);
        continue;
      }
      if (!this._stepAutomatedActor(g, seatIdx, nowMs)) {
        if (g.pendingPlay?.canCancel) {
          E.cancelPendingPlay(g);
          continue;
        }
        break;
      }
    }
  }

  _initNewMatch(nowMs) {
    if (!this.room) return;
    this.room.status = 'playing';
    this.room.botNextActionAt = null;
    this.room.botContinuePending = false;
    this.room.botUnoAction = null;
    this.room.game = E.createInitialState({
      gameMode: this.room.settings.gameMode,
      finishMode: this.room.settings.finishMode,
      skipHandoff: true,
      nowMs,
      playerConfigs: this.room.seats.map((s) => ({
        name: s.name,
        occupied: s.occupied,
        isBot: s.isBot,
      })),
    });
    this.room.lastActivity = nowMs;
    this.room.turnDeadline = null;
    this.room.turnTimerKey = null;
    this._runAutomatedTurns(nowMs);
    this._syncTurnTimer(nowMs);
  }

  _setAttachmentSeat(ws, seat, roomCode, fallbackPlayerId) {
    const prev = ws.deserializeAttachment() || {};
    ws.serializeAttachment({
      playerId: seat?.playerId || prev.playerId || fallbackPlayerId,
      name: seat?.name || prev.name || 'Player',
      roomCode: roomCode || prev.roomCode,
      seatIndex: seat ? seat.seatIndex : null,
    });
  }

  _evictDuplicateSeatSockets(seatIndex, activeWs) {
    for (const other of this.ctx.getWebSockets()) {
      if (other === activeWs) continue;
      const att = other.deserializeAttachment() || {};
      if (att.seatIndex === seatIndex) {
        other.serializeAttachment({ ...att, seatIndex: null });
        try {
          other.close(4001, 'Replaced by newer connection');
        } catch {
          // ignore already closing
        }
      }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const roomCode = normalizeRoomCode(url.searchParams.get('room'));
    const playerId = String(url.searchParams.get('playerId') || '').trim().slice(0, 64) || crypto.randomUUID();
    const playerName = cleanName(url.searchParams.get('name'), 'Player');

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      playerId,
      name: playerName,
      roomCode,
      seatIndex: null,
    });

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  async alarm() {
    const nowMs = Date.now();
    if (!this.room) {
      this._clearStoredRoom();
      return;
    }

    const lastActivity = Number(this.room.lastActivity || 0);
    if (lastActivity > 0 && nowMs - lastActivity >= ROOM_IDLE_TTL_MS) {
      logRoom('info', 'room_idle_reaped', { roomCode: this.room.code });
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(4000, 'Room closed due to inactivity');
        } catch {
          // ignore
        }
      }
      this.room = null;
      this._clearStoredRoom();
      return;
    }

    let changed = false;
    if (
      this._hasOnlineHuman() &&
      this.room.status === 'playing' &&
      this.room.game &&
      this.room.game.phase !== 'gameover' &&
      this.room.botUnoAction &&
      nowMs >= this.room.botUnoAction.executeAt
    ) {
      const action = this.room.botUnoAction;
      this.room.botUnoAction = null;
      if (this.room.game.unoWindow) {
        if (action.kind === 'call_uno') {
          const r = E.callUno(this.room.game, action.botId, nowMs);
          if (r.ok) changed = true;
        } else if (action.kind === 'catch_uno') {
          const r = E.catchUno(this.room.game, action.botId, action.targetId, nowMs);
          if (r.ok) {
            changed = true;
            this._maybeBotChat(this.room.seats[action.botId], 'caught_uno', nowMs, 1.4);
          }
        }
      }
    }

    if (
      this._hasOnlineHuman() &&
      this.room.status === 'playing' &&
      this.room.game &&
      this.room.game.phase !== 'gameover' &&
      ((typeof this.room.botNextActionAt === 'number' && nowMs >= this.room.botNextActionAt) ||
        (this.room.botContinuePending && typeof this.room.botNextActionAt !== 'number'))
    ) {
      if (this._stepSingleAutomatedAction(nowMs)) {
        changed = true;
      }
      this._runAutomatedTurns(nowMs);
    }

    if (
      this.room.status === 'playing' &&
      this.room.settings?.turnTimerEnabled &&
      typeof this.room.turnDeadline === 'number' &&
      nowMs >= this.room.turnDeadline
    ) {
      const timedOutSeatIdx = this.room.game.currentPlayerIndex;
      const timedOutSeat = this.room.seats[timedOutSeatIdx];
      this._forceTimeoutTurn(nowMs);
      this._runAutomatedTurns(nowMs);
      changed = true;
      if (timedOutSeat && !timedOutSeat.isBot) {
        for (const ws of this.ctx.getWebSockets()) {
          const att = ws.deserializeAttachment() || {};
          if (att.seatIndex === timedOutSeatIdx) {
            sendJson(ws, {
              type: 'notice',
              message: 'Time up — we played your turn for you.',
              payload: { message: 'Time up — we played your turn for you.' },
            });
          }
        }
      }
    }

    if (changed) {
      this._persistRoom(nowMs);
      if (this._hasOnlineHuman()) {
        this._broadcastState({ nowMs });
      }
    } else {
      await this._scheduleNextAlarm(nowMs);
    }
  }

  async webSocketMessage(ws, rawMessage) {
    const nowMs = Date.now();
    const byteLength =
      typeof rawMessage === 'string'
        ? new TextEncoder().encode(rawMessage).byteLength
        : rawMessage?.byteLength ?? 0;
    if (byteLength > MAX_WS_MESSAGE_BYTES) {
      sendError(ws, 'Message exceeds size limit.');
      return;
    }

    let msg;
    try {
      const text =
        typeof rawMessage === 'string'
          ? rawMessage
          : new TextDecoder().decode(rawMessage);
      msg = JSON.parse(text);
    } catch {
      sendError(ws, 'Invalid JSON message.');
      return;
    }

    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      sendError(ws, 'Missing message type.');
      return;
    }

    const att = ws.deserializeAttachment() || {};
    const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : msg;
    const msgType = msg.type;

    try {
      // 1. Join or create room
      if (msgType === 'join' || msgType === 'create_room' || msgType === 'join_room') {
        const roomCode = normalizeRoomCode(att.roomCode || payload.roomCode);
        if (!roomCode) {
          sendError(ws, 'Invalid room code.');
          return;
        }
        const reqRoomCode = payload.roomCode ? normalizeRoomCode(payload.roomCode) : '';
        if (att.roomCode && reqRoomCode && reqRoomCode !== att.roomCode) {
          sendError(ws, 'Room code mismatch for this connection.');
          return;
        }

        const pId = String(payload.playerId || att.playerId || '').trim() || crypto.randomUUID();
        const token = String(payload.sessionToken || '');
        const pName = cleanName(payload.playerName || payload.name || att.name, 'Player');
        // Explicit intent distinguishes "join an existing room" from "create a
        // new one". Legacy clients that send plain 'join' with no intent keep
        // the old create-if-missing behaviour for backwards compatibility.
        const intent =
          msgType === 'create_room'
            ? 'create'
            : msgType === 'join_room'
            ? 'join'
            : payload.intent === 'create' || payload.intent === 'join'
            ? payload.intent
            : null;

        if (!this.room && intent === 'join') {
          sendJson(ws, {
            type: 'join_failed',
            code: 'ROOM_NOT_FOUND',
            roomCode,
            message: `Room ${roomCode} not found. Check the code, or create it instead.`,
            payload: {
              code: 'ROOM_NOT_FOUND',
              roomCode,
              message: `Room ${roomCode} not found. Check the code, or create it instead.`,
            },
          });
          return;
        }

        if (!this.room) {
          this.room = this._createRoomRecord(roomCode, pName, pId, nowMs);
          const seat = this.room.seats[0];
          this._setAttachmentSeat(ws, seat, roomCode, pId);
          this._persistRoom(nowMs);
          sendJson(ws, {
            type: 'joined',
            payload: {
              roomCode,
              seatIndex: seat.seatIndex,
              sessionToken: seat.sessionToken,
              playerId: pId,
            },
            roomCode,
            seatIndex: seat.seatIndex,
            sessionToken: seat.sessionToken,
          });
          this._broadcastState({ includeChat: true, nowMs });
          return;
        }

        if (intent === 'create') {
          const reclaimSeat = this.room.seats.find(
            (seat) => seat.occupied && !seat.isBot && seat.playerId === pId && token && token === seat.sessionToken
          );
          if (!reclaimSeat) {
            sendJson(ws, {
              type: 'join_failed',
              code: 'ROOM_EXISTS',
              roomCode: this.room.code,
              message: `Room ${this.room.code} already exists. Join it instead, or create a different room.`,
              payload: {
                code: 'ROOM_EXISTS',
                roomCode: this.room.code,
                message: `Room ${this.room.code} already exists. Join it instead, or create a different room.`,
              },
            });
            return;
          }
        }

        // If playerId already belongs to an occupied seat, require matching sessionToken to reclaim it
        const existingSeat = this.room.seats.find(
          (s) => s.occupied && !s.isBot && s.playerId && s.playerId === pId
        );
        if (existingSeat) {
          if (!token || token !== existingSeat.sessionToken) {
            sendError(ws, 'That player session is already in this room. Use your original session to reconnect.');
            return;
          }
          this._evictDuplicateSeatSockets(existingSeat.seatIndex, ws);
          existingSeat.online = true;
          this.room.lastActivity = nowMs;
          this._setAttachmentSeat(ws, existingSeat, this.room.code, pId);
          this._persistRoom(nowMs);
          sendJson(ws, {
            type: 'joined',
            payload: {
              roomCode: this.room.code,
              seatIndex: existingSeat.seatIndex,
              sessionToken: existingSeat.sessionToken,
              playerId: pId,
            },
            roomCode: this.room.code,
            seatIndex: existingSeat.seatIndex,
            sessionToken: existingSeat.sessionToken,
          });
          this._broadcastState({ includeChat: true, nowMs });
          return;
        }

        if (this.room.status !== 'lobby') {
          sendError(ws, 'Game already in progress. Use your reconnect link or start a new room.');
          return;
        }

        let seat = this.room.seats.find((s) => !s.occupied);
        if (!seat) {
          seat = this.room.seats.find((s) => s.isBot);
        }
        if (!seat) {
          sendError(ws, `Room ${this.room.code} is already full (4/4).`);
          return;
        }

        seat.occupied = true;
        seat.isBot = false;
        seat.online = true;
        seat.botArchetype = null;
        seat.name = cleanName(pName, `Player ${seat.seatIndex + 1}`);
        seat.playerId = pId;
        seat.sessionToken = crypto.randomUUID().replace(/-/g, '');
        this.room.lastActivity = nowMs;

        this._setAttachmentSeat(ws, seat, this.room.code, pId);
        this._persistRoom(nowMs);
        sendJson(ws, {
          type: 'joined',
          payload: {
            roomCode: this.room.code,
            seatIndex: seat.seatIndex,
            sessionToken: seat.sessionToken,
            playerId: pId,
          },
          roomCode: this.room.code,
          seatIndex: seat.seatIndex,
          sessionToken: seat.sessionToken,
        });
        this._broadcastState({ includeChat: true, nowMs });
        return;
      }

      // 2. Rejoin existing room session (requires valid sessionToken)
      if (msgType === 'rejoin' || msgType === 'rejoin_room') {
        if (!this.room) {
          sendJson(ws, { type: 'rejoin_failed', message: 'Room no longer exists.' });
          return;
        }
        const token = String(payload.sessionToken || '');
        if (!token) {
          sendJson(ws, { type: 'rejoin_failed', message: 'Session token missing.' });
          return;
        }
        const seat = this.room.seats.find(
          (s) => s.occupied && !s.isBot && s.sessionToken === token
        );
        if (!seat) {
          sendJson(ws, { type: 'rejoin_failed', message: 'Session expired or invalid.' });
          return;
        }

        this._evictDuplicateSeatSockets(seat.seatIndex, ws);
        seat.online = true;
        this.room.lastActivity = nowMs;
        this._setAttachmentSeat(ws, seat, this.room.code, seat.playerId);
        if (this.room.status === 'playing' && this.room.botContinuePending) {
          this._runAutomatedTurns(nowMs);
        }
        this._persistRoom(nowMs);
        sendJson(ws, {
          type: 'joined',
          payload: {
            roomCode: this.room.code,
            seatIndex: seat.seatIndex,
            sessionToken: seat.sessionToken,
            playerId: seat.playerId,
          },
          roomCode: this.room.code,
          seatIndex: seat.seatIndex,
          sessionToken: seat.sessionToken,
        });
        this._broadcastState({ includeChat: true, nowMs });
        return;
      }

      // Require joined seat for all remaining actions
      if (!this.room || typeof att.seatIndex !== 'number') {
        sendError(ws, 'Join a room first.');
        return;
      }

      const seatIndex = att.seatIndex;
      const room = this.room;
      const seat = room.seats[seatIndex];
      if (!seat) {
        sendError(ws, 'Invalid seat session.');
        return;
      }

      // 3. Leave room
      if (msgType === 'leave_room') {
        ws.serializeAttachment({ ...att, seatIndex: null });
        if (room.status === 'lobby') {
          seat.occupied = false;
          seat.isBot = false;
          seat.online = false;
          seat.name = seat.defaultName;
          seat.playerId = null;
          seat.sessionToken = null;

          if (room.hostSeat === seatIndex) {
            const nextHuman = room.seats.find((s) => s.occupied && !s.isBot);
            if (nextHuman) {
              room.hostSeat = nextHuman.seatIndex;
            } else {
              this.room = null;
              this._clearStoredRoom();
              sendJson(ws, { type: 'left_room' });
              return;
            }
          }
        } else {
          seat.online = false;
        }

        sendJson(ws, { type: 'left_room' });
        this._syncOnlineFlags();
        this._persistRoom(nowMs);
        if (this.room) this._broadcastState({ nowMs });
        return;
      }

      // 4. Chat & Ping
      if (msgType === 'send_chat') {
        if (nowMs - (room.lastChatBySeat?.[seatIndex] || 0) < 450) return;
        room.lastChatBySeat = room.lastChatBySeat || {};
        room.lastChatBySeat[seatIndex] = nowMs;

        const text = String(payload.text || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 200);
        if (!text) return;

        const chatMsg = {
          id: crypto.randomUUID(),
          senderSeat: seatIndex,
          senderName: seat.name,
          senderColor: seat.color,
          text,
          timestamp: nowMs,
        };
        room.chatHistory = [...(room.chatHistory || []), chatMsg].slice(-CHAT_HISTORY_LIMIT);
        room.lastActivity = nowMs;
        this._persistRoom(nowMs);
        this._broadcastRaw({
          type: 'chat_message',
          roomCode: room.code,
          message: chatMsg,
        });
        return;
      }

      if (msgType === 'send_ping') {
        if (nowMs - (room.lastPingBySeat?.[seatIndex] || 0) < 2500) {
          sendError(ws, 'Wait a moment before pinging again.');
          return;
        }
        room.lastPingBySeat = room.lastPingBySeat || {};
        room.lastPingBySeat[seatIndex] = nowMs;

        let targetName = null;
        if (room.status === 'playing' && room.game && room.game.phase !== 'gameover') {
          const cur = room.game.players[room.game.currentPlayerIndex];
          if (cur && cur.id !== seatIndex) targetName = cur.name;
        }

        const ping = {
          id: crypto.randomUUID(),
          senderSeat: seatIndex,
          senderName: seat.name,
          senderColor: seat.color,
          targetName,
          timestamp: nowMs,
        };
        this._broadcastRaw({
          type: 'player_ping',
          roomCode: room.code,
          ping,
        });
        return;
      }

      // 5. Lobby controls
      if (msgType === 'switch_seat' || msgType === 'toggle_bot' || msgType === 'fill_bots' || msgType === 'update_settings' || msgType === 'rename_player') {
        room.lastLobbyActionBySeat = room.lastLobbyActionBySeat || {};
        if (nowMs - (room.lastLobbyActionBySeat[seatIndex] || 0) < LOBBY_CONTROL_COOLDOWN_MS) {
          return;
        }
        room.lastLobbyActionBySeat[seatIndex] = nowMs;
      }

      if (msgType === 'switch_seat') {
        if (room.status !== 'lobby') return;
        const targetIdx = Number(payload.seatIndex);
        const target = room.seats[targetIdx];
        if (!target || targetIdx === seatIndex) return;
        if (target.occupied && !target.isBot) {
          sendError(ws, 'That color seat is already taken.');
          return;
        }

        const prevName = seat.name;
        const prevToken = seat.sessionToken;
        const prevPid = seat.playerId;
        const targetWasBot = Boolean(target.occupied && target.isBot);
        const botName = targetWasBot ? target.name : null;
        const botArchetype = targetWasBot ? target.botArchetype : null;

        if (targetWasBot) {
          // Swap: the bot moves to the seat being vacated instead of being
          // silently kicked out of the lobby (player count stays the same).
          seat.occupied = true;
          seat.isBot = true;
          seat.online = true;
          seat.botArchetype = botArchetype;
          seat.name = botName;
          seat.sessionToken = null;
          seat.playerId = null;
        } else {
          seat.occupied = false;
          seat.isBot = false;
          seat.online = false;
          seat.botArchetype = null;
          seat.name = seat.defaultName;
          seat.sessionToken = null;
          seat.playerId = null;
        }

        target.occupied = true;
        target.isBot = false;
        target.online = true;
        target.botArchetype = null;
        target.name = prevName;
        target.sessionToken = prevToken;
        target.playerId = prevPid;

        if (room.hostSeat === seatIndex) room.hostSeat = target.seatIndex;
        room.lastActivity = nowMs;

        this._setAttachmentSeat(ws, target, room.code, prevPid);
        this._persistRoom(nowMs);
        sendJson(ws, {
          type: 'joined',
          payload: {
            roomCode: room.code,
            seatIndex: target.seatIndex,
            sessionToken: target.sessionToken,
            playerId: target.playerId,
          },
          roomCode: room.code,
          seatIndex: target.seatIndex,
          sessionToken: target.sessionToken,
        });
        this._broadcastState({ nowMs });
        if (targetWasBot) {
          sendJson(ws, {
            type: 'notice',
            message: `You took the ${target.color} seat — ${botName} (bot) moved to your old seat.`,
            payload: {
              message: `You took the ${target.color} seat — ${botName} (bot) moved to your old seat.`,
            },
          });
        }
        return;
      }

      if (msgType === 'rename_player') {
        if (room.status !== 'lobby') {
          sendError(ws, 'You can only change your name in the lobby.');
          return;
        }
        const nextName = cleanName(payload.playerName || payload.name, '');
        if (!nextName) {
          sendError(ws, 'Name cannot be blank.');
          return;
        }
        seat.name = nextName;
        room.lastActivity = nowMs;
        this._persistRoom(nowMs);
        this._broadcastState({ nowMs });
        sendJson(ws, {
          type: 'notice',
          message: `Name updated to ${nextName}.`,
          payload: { message: `Name updated to ${nextName}.` },
        });
        return;
      }

      if (msgType === 'toggle_bot') {
        if (room.status !== 'lobby' || room.hostSeat !== seatIndex) {
          sendError(ws, 'Only the host can modify bots.');
          return;
        }
        const targetIdx = Number(payload.seatIndex);
        const target = room.seats[targetIdx];
        if (!target || targetIdx === room.hostSeat) return;
        if (target.occupied && !target.isBot) {
          sendError(ws, 'Seat is occupied by a human player.');
          return;
        }
        if (target.isBot) {
          this._clearBotFromSeat(target);
        } else {
          this._assignBotToSeat(target);
        }
        room.lastActivity = nowMs;
        this._persistRoom(nowMs);
        this._broadcastState({ nowMs });
        return;
      }

      if (msgType === 'fill_bots') {
        if (room.status !== 'lobby' || room.hostSeat !== seatIndex) {
          sendError(ws, 'Only the host can add bots.');
          return;
        }
        for (const s of room.seats) {
          if (!s.occupied) {
            this._assignBotToSeat(s);
          }
        }
        room.lastActivity = nowMs;
        this._persistRoom(nowMs);
        this._broadcastState({ nowMs });
        return;
      }

      if (msgType === 'update_settings') {
        if (room.status !== 'lobby' || room.hostSeat !== seatIndex) {
          sendError(ws, 'Only the host can change table rules.');
          return;
        }
        if (payload.gameMode === 'simple' || payload.gameMode === 'hybrid') {
          room.settings.gameMode = payload.gameMode;
        }
        if (payload.finishMode && Object.values(C.FINISH_MODES).includes(payload.finishMode)) {
          room.settings.finishMode = payload.finishMode;
        }
        if (typeof payload.turnTimerEnabled === 'boolean') {
          room.settings.turnTimerEnabled = payload.turnTimerEnabled;
        }
        room.lastActivity = nowMs;
        this._persistRoom(nowMs);
        this._broadcastState({ nowMs });
        return;
      }

      if (msgType === 'start_game') {
        if (room.status !== 'lobby' || room.hostSeat !== seatIndex) {
          sendError(ws, 'Only the host can start the match.');
          return;
        }
        if (payload.autoFillBots) {
          for (const s of room.seats) {
            if (!s.occupied) {
              this._assignBotToSeat(s);
            }
          }
        }
        const occupiedCount = room.seats.filter((s) => s.occupied).length;
        if (occupiedCount < 2) {
          sendError(ws, 'At least 2 players are required to start.');
          return;
        }
        this._initNewMatch(nowMs);
        this._persistRoom(nowMs);
        this._broadcastState({ nowMs });
        return;
      }

      if (msgType === 'restart' || msgType === 'rematch') {
        if (room.hostSeat !== seatIndex) {
          sendError(ws, 'Only the host can start a rematch.');
          return;
        }
        this._initNewMatch(nowMs);
        this._persistRoom(nowMs);
        this._broadcastState({ nowMs });
        return;
      }

      // 6. Active match actions
      if (!room.game || room.status !== 'playing') {
        sendError(ws, 'Game is not active.');
        return;
      }

      const g = room.game;
      room.lastActivity = nowMs;
      const prevSummary = g.lastMove?.summary || '';
      let res = { ok: false, error: `Unsupported action: ${msgType}` };

      // Out-of-turn anytime actions
      if (msgType === 'call_uno') {
        res = E.callUno(g, seatIndex, nowMs);
        if (!res.ok) {
          sendError(ws, res.error || 'Cannot call UNO right now.');
          return;
        }
        this._scheduleBotUnoReactions(nowMs);
        this._persistRoom(nowMs);
        this._broadcastState({ nowMs });
        return;
      }

      if (msgType === 'call_caught' || msgType === 'catch_uno') {
        const targetId = Number(payload.targetId);
        res = E.catchUno(g, seatIndex, targetId, nowMs);
        if (!res.ok) {
          sendError(ws, res.error || 'Cannot catch that player right now.');
          return;
        }
        const caughtSeat = room.seats[targetId];
        if (caughtSeat?.isBot) {
          this._maybeBotChat(caughtSeat, 'was_caught', nowMs, 1.4);
        }
        this._scheduleBotUnoReactions(nowMs);
        this._persistRoom(nowMs);
        this._broadcastState({ nowMs });
        return;
      }

      if (msgType === 'resolve_overload' || msgType === 'overload_token') {
        res = E.resolveOverloadShield(g, seatIndex, String(payload.tokenId || ''), nowMs);
        if (!res.ok) {
          sendError(ws, res.error || 'Invalid overload piece.');
          return;
        }
        this._runAutomatedTurns(nowMs);
        this._persistRoom(nowMs);
        this._broadcastState({ nowMs });
        return;
      }

      if (g.currentPlayerIndex !== seatIndex) {
        sendError(ws, 'Wait for your turn.');
        return;
      }

      switch (msgType) {
        case 'play_card':
        case 'select_card': {
          res = E.selectCardToPlay(g, Number(payload.cardId), { skipHandoff: true, nowMs });
          if (res.ok && g.phase === 'choose_color' && payload.chosenColor) {
            res = E.chooseWildColor(g, payload.chosenColor, { skipHandoff: true, nowMs });
          }
          if (res.ok && g.phase === 'choose_action') {
            if (payload.tokenId) {
              res = E.executeTokenAction(g, String(payload.tokenId), { skipHandoff: true, nowMs });
            } else if (payload.skipWildMove && g.pendingPlay?.step === 'wild_move_optional') {
              res = E.skipWildMove(g, { skipHandoff: true, nowMs });
            }
          }
          break;
        }
        case 'choose_color':
          res = E.chooseWildColor(g, payload.color, { skipHandoff: true, nowMs });
          break;
        case 'token_action':
          res = E.executeTokenAction(g, String(payload.tokenId || ''), { skipHandoff: true, nowMs });
          break;
        case 'skip_wild_move':
          res = E.skipWildMove(g, { skipHandoff: true, nowMs });
          break;
        case 'cancel_pending':
          res = E.cancelPendingPlay(g);
          break;
        case 'draw_card':
          res = E.drawCardForTurn(g, true, nowMs);
          if (res.ok && g.phase === 'drawn_unplayable') {
            E.passAfterDraw(g, true, nowMs);
          }
          break;
        case 'pass_after_draw':
          res = E.passAfterDraw(g, true, nowMs);
          break;
        case 'take_pending_draw':
          res = E.resolvePendingDraw(g, { skipHandoff: true, nowMs });
          break;
        case 'choose_bonus':
        case 'hand_clear_bonus':
          res = E.chooseHandClearBonus(
            g,
            String(payload.choice || ''),
            payload.tokenId ? String(payload.tokenId) : undefined,
            nowMs
          );
          break;
        default:
          res = { ok: false, error: `Unsupported action: ${msgType}` };
      }

      if (!res.ok) {
        sendError(ws, res.error || 'Invalid move.');
        return;
      }

      this._maybeReactToMoveSummary(seatIndex, prevSummary, nowMs);
      this._runAutomatedTurns(nowMs);
      this._persistRoom(nowMs);
      this._broadcastState({ nowMs });
    } catch (err) {
      logRoom('error', 'ws_message_unhandled_error', {
        roomCode: this.room?.code || att.roomCode,
        seatIndex: att.seatIndex,
        msgType,
        message: err instanceof Error ? err.message : String(err),
      });
      sendError(ws, 'Server error applying move. Please try again.');
    }
  }

  async webSocketClose(ws) {
    const nowMs = Date.now();
    const att = ws.deserializeAttachment() || {};
    if (typeof att.seatIndex === 'number') {
      ws.serializeAttachment({ ...att, seatIndex: null });
    }
    if (!this.room) return;
    this._syncOnlineFlags();

    if (!this._hasOnlineHuman() && (this.room.status === 'gameover' || !this.room.seats.some((s) => s.occupied && !s.isBot))) {
      this.room = null;
      this._clearStoredRoom();
      return;
    }

    this._persistRoom(nowMs);
    if (this._hasOnlineHuman()) {
      this._broadcastState({ nowMs });
    }
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, 'WebSocket transport error');
    } catch {
      // ignore already closed socket
    }
    await this.webSocketClose(ws);
  }
}
