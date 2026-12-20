import '../../js/constants.js';
import '../../js/engine.js';
import '../../lib/bot-ai.js';
import type { ChatMessage, FinishMode, GameMode, PingEvent, RoomState } from '../types';

const _global = globalThis as Record<string, any>;
const C = _global.LudoUnoConstants;
const E = _global.LudoUnoEngine;
const BotAI = _global.LudoUnoBotAI;

const BOT_STEP_MS = 260;
const UNPLAYABLE_PAUSE_MS = 700;

interface LocalCallbacks {
  onState: (state: RoomState) => void;
  onChat: (roomCode: string, message: ChatMessage) => void;
  onPing: (ping: PingEvent) => void;
  onError: (message: string) => void;
}

export class LocalSoloSession {
  private callbacks: LocalCallbacks;
  private status: 'lobby' | 'playing' | 'gameover' = 'lobby';
  private mySeat = 0;
  private settings: { gameMode: GameMode; finishMode: FinishMode; turnTimerEnabled: boolean } = {
    gameMode: 'simple',
    finishMode: C.FINISH_MODES.BOUNCE,
    turnTimerEnabled: false,
  };
  private seats: Array<{
    seatIndex: number;
    color: 'red' | 'blue' | 'yellow' | 'green';
    name: string;
    occupied: boolean;
    isBot: boolean;
    online: boolean;
  }>;
  private game: any = null;
  private botTimer: number | null = null;
  private drawTimer: number | null = null;

  constructor(playerName: string, callbacks: LocalCallbacks) {
    this.callbacks = callbacks;
    const clean = playerName.trim().slice(0, 18) || 'Player 1';
    this.seats = C.PLAYERS.map((p: any, idx: number) => ({
      seatIndex: idx,
      color: p.color,
      name: idx === 0 ? clean : `${p.name} Bot`,
      occupied: true,
      isBot: idx !== 0,
      online: true,
    }));
    this.emitState();
  }

  private clearTimers() {
    if (this.botTimer !== null) {
      window.clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    if (this.drawTimer !== null) {
      window.clearTimeout(this.drawTimer);
      this.drawTimer = null;
    }
  }

  destroy() {
    this.clearTimers();
  }

  private buildState(): RoomState {
    const base: RoomState = {
      type: 'state',
      roomCode: 'SOLO',
      hostSeat: this.mySeat,
      mySeat: this.mySeat,
      status: this.status,
      settings: { ...this.settings },
      seats: this.seats.map((s) => ({ ...s })),
      turnDeadline: null,
      serverNow: Date.now(),
    };
    if (!this.game) return base;

    const g = this.game;
    const isMyTurn = g.currentPlayerIndex === this.mySeat;
    const myPlayer = g.players[this.mySeat];
    const playableCardIds =
      isMyTurn && (g.phase === 'playing' || g.phase === 'drawn_decision')
        ? g.phase === 'drawn_decision'
          ? g.drawnCardId
            ? [g.drawnCardId]
            : []
          : E.getPlayableCards(g, this.mySeat).map((c: any) => c.id)
        : [];

    base.game = {
      players: g.players.map((p: any, idx: number) => ({
        id: p.id,
        color: p.color,
        name: p.name,
        occupied: p.occupied !== false,
        isBot: p.isBot,
        online: this.seats[idx].online,
        cardCount: p.hand.length,
        tokens: p.tokens.map((t: any) => ({ ...t })),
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
      comboStreak: { ...g.comboStreak },
      pendingDrawCount: g.pendingDrawCount || 0,
      pendingDrawTier: g.pendingDrawTier || null,
      unoCalledBy: g.unoCalledBy ? { ...g.unoCalledBy } : {},
      unoPenaltyApplied: g.unoPenaltyApplied ? { ...g.unoPenaltyApplied } : {},
      catchablePlayerIds: E.getCatchablePlayerIds(g).filter((id: number) => id !== this.mySeat),
      unoWindow: g.unoWindow ? { playerId: g.unoWindow.playerId, expiresAt: g.unoWindow.expiresAt } : null,
      pendingOverload: g.pendingOverload
        ? {
            playerId: g.pendingOverload.playerId,
            handCount: g.pendingOverload.handCount,
            tokenIds: E.getActiveBoardTokens(g.players[g.pendingOverload.playerId]).map((t: any) => t.id),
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
      lastMove: g.lastMove ? { ...g.lastMove } : null,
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
      myHand: myPlayer ? myPlayer.hand.slice() : [],
      playableCardIds,
      drawnCardId: isMyTurn ? g.drawnCardId : null,
    };

    return base;
  }

  private emitState() {
    this.callbacks.onState(this.buildState());
  }

  private onStateChanged() {
    this.clearTimers();
    const g = this.game;
    if (!g) {
      this.emitState();
      return;
    }

    if (g.phase === 'gameover') {
      this.status = 'gameover';
      this.emitState();
      return;
    }

    if (g.phase === 'drawn_unplayable') {
      this.emitState();
      this.drawTimer = window.setTimeout(() => {
        if (this.game && this.game.phase === 'drawn_unplayable') {
          E.passAfterDraw(this.game, true);
          this.onStateChanged();
        }
      }, UNPLAYABLE_PAUSE_MS);
      return;
    }

    const activeActorIndex =
      g.phase === 'overload_shield' && g.pendingOverload
        ? g.pendingOverload.playerId
        : g.currentPlayerIndex;
    const currentSeat = this.seats[activeActorIndex];

    this.emitState();

    if (currentSeat && currentSeat.isBot) {
      this.botTimer = window.setTimeout(() => this.runBotStep(), BOT_STEP_MS);
    }
  }

  private runBotStep() {
    const g = this.game;
    if (!g || g.phase === 'gameover') return;

    if (g.phase === 'overload_shield' && g.pendingOverload) {
      const ovSeat = this.seats[g.pendingOverload.playerId];
      if (!ovSeat || !ovSeat.isBot) return;
      const tok = BotAI.chooseBotOverloadToken(g, ovSeat.seatIndex);
      if (tok) {
        E.resolveOverloadShield(g, ovSeat.seatIndex, tok.id);
        this.onStateChanged();
      }
      return;
    }

    const seat = this.seats[g.currentPlayerIndex];
    if (!seat || !seat.isBot) return;
    const player = g.players[g.currentPlayerIndex];

    if (g.phase === 'hand_clear_bonus' && g.pendingHandClear) {
      const pick = BotAI.chooseBotHandClearBonus(g, player.id);
      E.chooseHandClearBonus(g, pick.choice, pick.tokenId);
      this.onStateChanged();
      return;
    }

    if (g.phase === 'playing') {
      if (player.hand.length === 2 && !g.unoCalledBy[player.id] && Math.random() < 0.45) {
        E.callUno(g, player.id, Date.now());
      }
      if (g.pendingDrawCount > 0) {
        const card = BotAI.chooseBotCard(g, player);
        if (card) E.selectCardToPlay(g, card.id, { skipHandoff: true });
        else E.resolvePendingDraw(g, { skipHandoff: true });
        this.onStateChanged();
        return;
      }
      const card = BotAI.chooseBotCard(g, player);
      if (card) E.selectCardToPlay(g, card.id, { skipHandoff: true });
      else E.drawCardForTurn(g, true);
      this.onStateChanged();
      return;
    }

    if (g.phase === 'drawn_decision') {
      if (g.drawnCardId) E.selectCardToPlay(g, g.drawnCardId, { skipHandoff: true });
      else E.passAfterDraw(g, true);
      this.onStateChanged();
      return;
    }

    if (g.phase === 'choose_color') {
      const color = BotAI.pickBestWildColor(g, player);
      E.chooseWildColor(g, color, { skipHandoff: true });
      this.onStateChanged();
      return;
    }

    if (g.phase === 'choose_action' && g.pendingPlay) {
      const step = g.pendingPlay.step;
      if (step === 'move_token' || step === 'wild_move_optional') {
        const tok = BotAI.chooseBotMoveToken(g, player.id, g.pendingPlay.steps);
        if (tok) E.executeTokenAction(g, tok.id, { skipHandoff: true });
        else if (step === 'wild_move_optional') E.skipWildMove(g, { skipHandoff: true });
      } else if (step === 'swap_select_own') {
        const pair = BotAI.chooseBotZeroSwap(g, player.id);
        if (pair) E.executeTokenAction(g, pair.ownToken.id, { skipHandoff: true });
      } else if (step === 'swap_select_opponent') {
        const pair = BotAI.chooseBotZeroSwap(g, player.id);
        if (pair) E.executeTokenAction(g, pair.oppToken.id, { skipHandoff: true });
      } else if (step === 'wild4_damage') {
        const target = BotAI.chooseBotWild4Target(g, player.id);
        if (target) E.executeTokenAction(g, target.id, { skipHandoff: true });
      }
      this.onStateChanged();
    }
  }

  private initMatch() {
    this.clearTimers();
    this.status = 'playing';
    this.game = E.createInitialState({
      gameMode: this.settings.gameMode,
      finishMode: this.settings.finishMode,
      skipHandoff: true,
      playerConfigs: this.seats.map((s) => ({
        name: s.name,
        occupied: s.occupied,
        isBot: s.isBot,
        online: s.online,
      })),
    });
    this.onStateChanged();
  }

  handle(msg: Record<string, any>) {
    const type = String(msg.type || '');

    if (type === 'start_game' || type === 'rematch') {
      const occupiedCount = this.seats.filter((s) => s.occupied).length;
      if (occupiedCount < 2) {
        this.callbacks.onError('Turn on at least 1 Bot seat to start.');
        return;
      }
      this.initMatch();
      return;
    }

    if (type === 'toggle_bot' && this.status === 'lobby') {
      const seatIdx = Number(msg.seatIndex);
      const seat = this.seats[seatIdx];
      if (!seat || seatIdx === this.mySeat) return;
      if (seat.occupied && seat.isBot) {
        seat.occupied = false;
        seat.isBot = false;
        seat.name = `Open Seat ${seatIdx + 1}`;
      } else if (!seat.occupied) {
        seat.occupied = true;
        seat.isBot = true;
        seat.name = `${C.PLAYERS[seatIdx].name} Bot`;
      }
      this.emitState();
      return;
    }

    if (type === 'switch_seat' && this.status === 'lobby') {
      const targetIdx = Number(msg.seatIndex);
      const target = this.seats[targetIdx];
      if (!target || targetIdx === this.mySeat) return;
      const prev = this.seats[this.mySeat];
      const myName = prev.name;
      prev.occupied = true;
      prev.isBot = true;
      prev.name = `${C.PLAYERS[this.mySeat].name} Bot`;
      target.occupied = true;
      target.isBot = false;
      target.name = myName;
      this.mySeat = targetIdx;
      this.emitState();
      return;
    }

    if (type === 'update_settings' && this.status === 'lobby') {
      if (msg.gameMode === 'simple' || msg.gameMode === 'hybrid') {
        this.settings.gameMode = msg.gameMode;
      }
      if (
        msg.finishMode === C.FINISH_MODES.BOUNCE ||
        msg.finishMode === C.FINISH_MODES.FORGIVING ||
        msg.finishMode === C.FINISH_MODES.EXACT
      ) {
        this.settings.finishMode = msg.finishMode;
      }
      this.emitState();
      return;
    }

    if (type === 'send_chat') {
      const text = String(msg.text || '').replace(/\s+/g, ' ').trim().slice(0, 240);
      if (!text) return;
      const seat = this.seats[this.mySeat];
      this.callbacks.onChat('SOLO', {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        senderSeat: seat.seatIndex,
        senderName: seat.name,
        senderColor: seat.color,
        text,
        timestamp: Date.now(),
      });
      return;
    }

    if (type === 'send_ping') {
      const seat = this.seats[this.mySeat];
      this.callbacks.onPing({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        senderSeat: seat.seatIndex,
        senderName: seat.name,
        senderColor: seat.color,
        targetName: null,
        timestamp: Date.now(),
      });
      return;
    }

    const g = this.game;
    if (!g || this.status !== 'playing') return;

    let res: { ok: boolean; error?: string } = { ok: false, error: 'Invalid move' };
    if (type === 'call_uno') {
      res = E.callUno(g, this.mySeat, Date.now());
      if (!res.ok) this.callbacks.onError(res.error || 'Cannot call UNO right now.');
      else this.emitState();
      return;
    }
    if (type === 'catch_uno') {
      res = E.catchUno(g, this.mySeat, Number(msg.targetId));
      if (!res.ok) this.callbacks.onError(res.error || 'Cannot catch that player right now.');
      else this.emitState();
      return;
    }
    if (type === 'overload_token') {
      res = E.resolveOverloadShield(g, this.mySeat, String(msg.tokenId));
      if (!res.ok) this.callbacks.onError(res.error || 'Invalid overload piece.');
      else this.onStateChanged();
      return;
    }

    if (g.currentPlayerIndex !== this.mySeat) {
      this.callbacks.onError('Wait for your turn.');
      return;
    }

    switch (type) {
      case 'select_card':
        res = E.selectCardToPlay(g, Number(msg.cardId), { skipHandoff: true });
        break;
      case 'choose_color':
        res = E.chooseWildColor(g, msg.color, { skipHandoff: true });
        break;
      case 'token_action':
        res = E.executeTokenAction(g, String(msg.tokenId), { skipHandoff: true });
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
          String(msg.choice || ''),
          msg.tokenId ? String(msg.tokenId) : undefined
        );
        break;
      default:
        return;
    }

    if (!res.ok) {
      this.callbacks.onError(res.error || 'Invalid move.');
      return;
    }

    this.onStateChanged();
  }
}
