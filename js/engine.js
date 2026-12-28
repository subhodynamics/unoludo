/**
 * Pure state machine & rules engine for the Ludo-Uno hybrid board game.
 * Supports 4-player pass-and-play, 108-card Uno deck, 3-color combo deployment,
 * 0-card outer-track swap, Reverse 1-round movement reversal, 3-shield combat,
 * and configurable Finish landing rules.
 */
(function (root) {
  'use strict';

  const C =
    typeof module !== 'undefined' && module.exports
      ? require('./constants.js')
      : root.LudoUnoConstants;

  /**
   * Build the standard 108-card Uno deck.
   * Per color (x4): one 0, two each of 1..9, two Skip, two Reverse, two Draw Two = 25 * 4 = 100.
   * Wilds: four Wild, four Wild Draw Four = 8. Total = 108.
   */
  function createDeck() {
    const deck = [];
    let nextId = 1;

    for (const color of C.COLORS) {
      deck.push({ id: nextId++, color, type: 'number', value: '0', num: 0, label: '0' });
      for (let n = 1; n <= 9; n++) {
        for (let copy = 0; copy < 2; copy++) {
          deck.push({
            id: nextId++,
            color,
            type: 'number',
            value: String(n),
            num: n,
            label: String(n),
          });
        }
      }
      const actions = [
        { type: 'skip', value: 'skip', label: 'Skip' },
        { type: 'reverse', value: 'reverse', label: 'Reverse' },
        { type: 'draw2', value: 'draw2', label: '+2' },
      ];
      for (const act of actions) {
        for (let copy = 0; copy < 2; copy++) {
          deck.push({
            id: nextId++,
            color,
            type: act.type,
            value: act.value,
            num: null,
            label: act.label,
          });
        }
      }
    }

    for (let i = 0; i < 4; i++) {
      deck.push({ id: nextId++, color: 'wild', type: 'wild', value: 'wild', num: null, label: 'Wild' });
    }
    for (let i = 0; i < 4; i++) {
      deck.push({
        id: nextId++,
        color: 'wild',
        type: 'wild4',
        value: 'wild4',
        num: null,
        label: '+4',
      });
    }

    return deck;
  }

  function shuffle(array, rng) {
    const rand = rng || Math.random;
    const arr = array.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function createInitialState(options) {
    const opts = options || {};
    const rng = opts.rng || Math.random;
    const gameMode = opts.gameMode === 'simple' ? 'simple' : 'hybrid';
    const finishMode = opts.finishMode || C.FINISH_MODES.BOUNCE;
    const skipHandoff = opts.skipHandoff !== undefined ? Boolean(opts.skipHandoff) : true;
    const playerConfigs = opts.playerConfigs || null;
    const startShields = gameMode === 'simple' ? 1 : C.INITIAL_SHIELDS;

    let deck = shuffle(createDeck(), rng);

    const players = C.PLAYERS.map((p, idx) => {
      const cfg = playerConfigs && playerConfigs[idx] ? playerConfigs[idx] : {};
      const occupied = cfg.occupied !== undefined ? Boolean(cfg.occupied) : true;
      const hand = occupied ? deck.splice(0, C.INITIAL_HAND_SIZE) : [];
      // 1 token starts on Start square (progress 0), 3 tokens in Home Base
      const tokens = occupied
        ? [
            {
              id: `${p.color}-0`,
              playerId: p.id,
              color: p.color,
              slotIndex: 0,
              status: 'active', // 'base' | 'active' | 'finished'
              progress: 0,
              shields: startShields,
            },
            {
              id: `${p.color}-1`,
              playerId: p.id,
              color: p.color,
              slotIndex: 1,
              status: 'base',
              progress: -1,
              shields: startShields,
            },
            {
              id: `${p.color}-2`,
              playerId: p.id,
              color: p.color,
              slotIndex: 2,
              status: 'base',
              progress: -1,
              shields: startShields,
            },
            {
              id: `${p.color}-3`,
              playerId: p.id,
              color: p.color,
              slotIndex: 3,
              status: 'base',
              progress: -1,
              shields: startShields,
            },
          ]
        : [];

      return {
        id: p.id,
        color: p.color,
        name: cfg.name || p.name,
        occupied,
        isBot: Boolean(cfg.isBot),
        startTrackIndex: p.startTrackIndex,
        hand,
        tokens,
        ownColorCombo: 0, // Personal progress toward 3 cards of player's own color
      };
    });

    const firstActiveIndex = Math.max(
      0,
      players.findIndex((p) => p.occupied)
    );

    // Flip 1 non-action (number) card onto the discard pile to start
    const nonActionIdx = deck.findIndex((card) => card.type === 'number');
    const starterCard = nonActionIdx >= 0 ? deck.splice(nonActionIdx, 1)[0] : deck.shift();
    const discardPile = [starterCard];

    return {
      players,
      deck,
      discardPile,
      burnPile: [], // Cards burned face-down by Overload (reshuffled back when deck empties)
      gameMode,
      activeColor: starterCard.color,
      currentPlayerIndex: firstActiveIndex,
      turnDirection: 1, // 1 = clockwise, -1 = counter-clockwise
      reverseMoveTurnsLeft: 0, // >0 means movement is reversed for remaining turns of the round
      comboStreak: {
        color: null, // Shared discard pile color run
        count: 0,
      },
      // +2 / Wild / Wild +4 stacking state (Wild and Wild +4 playable anytime)
      pendingDrawCount: 0,
      pendingDrawTier: null, // null | 'draw2' | 'wild4'
      // UNO / CAUGHT state
      unoCalledBy: {},       // { [playerId]: true }
      unoPenaltyApplied: {}, // { [playerId]: true } forfeits next Hand Clear bonus
      unoWindow: null,       // { playerId, expiresAt, unoDeadlineTs }
      // Pending penalty/bonus prompts
      pendingOverload: null,
      pendingHandClear: null,
      lastOverloadEvent: null,
      lastUnoEvent: null,
      finishMode,
      turnCount: 1,
      startedAt: typeof opts.nowMs === 'number' ? opts.nowMs : Date.now(),
      phase: skipHandoff ? 'playing' : 'handoff', // 'handoff' | 'playing' | 'choose_color' | 'choose_action' | 'drawn_decision' | 'gameover'
      pendingPlay: null, // Holds active card play awaiting color/token/target choice
      drawnCardId: null, // Highlighted card if player just drew 1 card
      lastMove: null,    // { playerId, playerName, playerColor, card, summary }
      winnerId: null,
      logs: [
        {
          turn: 1,
          color: starterCard.color,
          text: `Started with ${formatCardName(starterCard)}. ${players[firstActiveIndex].name} goes first.`,
        },
      ],
      rng,
    };
  }

  function formatCardName(card) {
    if (!card) return '';
    if (card.color === 'wild') return card.type === 'wild4' ? 'Wild +4' : 'Wild';
    const cName = card.color.charAt(0).toUpperCase() + card.color.slice(1);
    return `${cName} ${card.label}`;
  }

  function getTopDiscard(state) {
    return state.discardPile[state.discardPile.length - 1];
  }

  function getCurrentPlayer(state) {
    return state.players[state.currentPlayerIndex];
  }

  function isCardPlayable(state, card) {
    if (!card) return false;
    // Wild and Wild +4 are playable anytime — including stacking onto draw2/wild4 chains
    if (card.type === 'wild' || card.type === 'wild4') return true;
    // During an active draw chain: draw2 accepts draw2 (+2), wild (+0), or wild4 (+4);
    // wild4 accepts wild (+0) or wild4 (+4).
    if (state.pendingDrawCount > 0) {
      return state.pendingDrawTier === 'draw2' && card.type === 'draw2';
    }
    if (card.color === state.activeColor) return true;
    const top = getTopDiscard(state);
    if (!top) return true;
    return card.value === top.value;
  }

  function getMaxShields(state) {
    return state.gameMode === 'simple' ? 1 : C.INITIAL_SHIELDS;
  }

  function getActiveBoardTokens(player) {
    return player.tokens.filter(
      (t) => t.status === 'active' && t.progress >= 0 && t.progress < C.FINISH_PROGRESS
    );
  }

  function getHandClearOptions(state, playerId) {
    const player = state.players[playerId];
    if (!player) {
      return { canDeploy: false, movableTokenIds: [], hasShieldTargets: false, hasStrikeTargets: false };
    }
    const maxShields = getMaxShields(state);
    const canDeploy = player.tokens.some((t) => t.status === 'base');
    const movableTokenIds = getMovableTokens(state, playerId, C.HAND_CLEAR_ADVANCE_STEPS).map(
      (m) => m.token.id
    );
    const hasShieldTargets = getActiveBoardTokens(player).some((t) => t.shields < maxShields);
    const hasStrikeTargets = getValidWild4DamageTargets(state, playerId).length > 0;
    return { canDeploy, movableTokenIds, hasShieldTargets, hasStrikeTargets };
  }

  function getCatchablePlayerIds(state) {
    if (!state.unoWindow) return [];
    const target = state.players[state.unoWindow.playerId];
    if (
      !target ||
      target.occupied === false ||
      target.hand.length !== 1 ||
      state.unoCalledBy[target.id]
    ) {
      return [];
    }
    return [target.id];
  }

  function getPlayableCards(state, playerIndex) {
    const idx = playerIndex !== undefined ? playerIndex : state.currentPlayerIndex;
    const player = state.players[idx];
    return player.hand.filter((card) => isCardPlayable(state, card));
  }

  function getGlobalTrackIndex(playerStartIndex, progress) {
    if (progress < 0 || progress > C.MAX_OUTER_PROGRESS) return null;
    return (playerStartIndex + progress) % 52;
  }

  function isTokenOnSafeSquare(token) {
    if (token.status !== 'active') return false;
    if (token.progress > C.MAX_OUTER_PROGRESS) return true; // Home column is safe
    const player = C.PLAYERS[token.playerId];
    const trackIdx = getGlobalTrackIndex(player.startTrackIndex, token.progress);
    return C.ALL_SAFE_INDICES.has(trackIdx);
  }

  function isTrackIndexSafe(trackIdx) {
    return C.ALL_SAFE_INDICES.has(trackIdx);
  }

  /**
   * Compute target progress for moving an active token by `steps` (positive = forward, negative = backward).
   * Returns { valid, targetProgress, bounced }
   */
  function computeMoveTarget(state, token, baseSteps) {
    if (token.status !== 'active') return { valid: false };
    const dir = state.reverseMoveTurnsLeft > 0 ? -1 : 1;
    const delta = baseSteps * dir;
    const rawTarget = token.progress + delta;

    // Backward movement clamps at Start square (0) so tokens never wrap backward into Home Column
    if (dir < 0) {
      return {
        valid: true,
        targetProgress: Math.max(0, rawTarget),
        bounced: false,
      };
    }

    if (rawTarget < C.FINISH_PROGRESS) {
      return { valid: true, targetProgress: rawTarget, bounced: false };
    }
    if (rawTarget === C.FINISH_PROGRESS) {
      return { valid: true, targetProgress: C.FINISH_PROGRESS, bounced: false };
    }

    // Overshoot cases (rawTarget > 56)
    const overshoot = rawTarget - C.FINISH_PROGRESS;
    if (state.finishMode === C.FINISH_MODES.FORGIVING) {
      return { valid: true, targetProgress: C.FINISH_PROGRESS, bounced: false };
    }
    if (state.finishMode === C.FINISH_MODES.BOUNCE) {
      // Allow overshooting Finish by 1-2 spaces to bounce back; larger overshoots also bounce within Home Column or stay blocked if >2
      if (overshoot <= 2) {
        return {
          valid: true,
          targetProgress: C.FINISH_PROGRESS - overshoot,
          bounced: true,
        };
      }
      return { valid: false };
    }
    // EXACT mode
    return { valid: false };
  }

  function getMovableTokens(state, playerId, steps) {
    const player = state.players[playerId];
    const results = [];
    for (const token of player.tokens) {
      if (token.status !== 'active') continue;
      const calc = computeMoveTarget(state, token, steps);
      if (calc.valid) {
        results.push({ token, ...calc });
      }
    }
    return results;
  }

  function getValidZeroSwapPairs(state, playerId) {
    const player = state.players[playerId];
    const ownOuterTokens = player.tokens.filter(
      (t) => t.status === 'active' && t.progress <= C.MAX_OUTER_PROGRESS
    );
    const opponentTargets = [];
    for (const opp of state.players) {
      if (opp.id === playerId) continue;
      for (const t of opp.tokens) {
        if (t.status !== 'active') continue;
        if (t.progress > C.MAX_OUTER_PROGRESS) continue; // Cannot target Home Columns
        const trackIdx = getGlobalTrackIndex(opp.startTrackIndex, t.progress);
        if (isTrackIndexSafe(trackIdx)) continue; // Cannot target Safe squares
        opponentTargets.push(t);
      }
    }
    return { ownOuterTokens, opponentTargets };
  }

  function getValidWild4DamageTargets(state, playerId) {
    const targets = [];
    for (const opp of state.players) {
      if (opp.id === playerId) continue;
      for (const t of opp.tokens) {
        if (t.status !== 'active') continue;
        if (t.progress > C.MAX_OUTER_PROGRESS) continue; // Home column is safe
        const trackIdx = getGlobalTrackIndex(opp.startTrackIndex, t.progress);
        if (isTrackIndexSafe(trackIdx)) continue; // Safe squares cannot lose lives
        targets.push(t);
      }
    }
    return targets;
  }

  function drawCardsFromDeck(state, count) {
    const drawn = [];
    for (let i = 0; i < count; i++) {
      if (state.deck.length === 0) {
        const hasDiscardExtras = state.discardPile.length > 1;
        const hasBurned = state.burnPile && state.burnPile.length > 0;
        if (!hasDiscardExtras && !hasBurned) break;
        const top = state.discardPile.length > 0 ? state.discardPile.pop() : null;
        const burnedCount = hasBurned ? state.burnPile.length : 0;
        const pool = state.discardPile.concat(hasBurned ? state.burnPile : []);
        state.deck = shuffle(pool, state.rng);
        state.discardPile = top ? [top] : [];
        state.burnPile = [];
        if (burnedCount > 0) {
          addLog(
            state,
            state.activeColor || 'wild',
            `Draw deck ran empty — reshuffled discard and ${burnedCount} burned card${burnedCount === 1 ? '' : 's'} back in.`
          );
        }
      }
      if (state.deck.length > 0) {
        drawn.push(state.deck.shift());
      }
    }
    return drawn;
  }

  function setLastMove(state, player, card, summary) {
    state.lastMove = {
      playerId: player.id,
      playerName: player.name,
      playerColor: player.color,
      card: card ? { ...card } : null,
      summary,
    };
  }

  function addLog(state, color, text) {
    state.logs.unshift({
      turn: state.turnCount,
      color,
      text,
    });
    if (state.logs.length > 40) {
      state.logs.length = 40;
    }
  }

  /**
   * Check and trigger 3-color deployment combo when a card of `resolvedColor` is played.
   * Triggers if EITHER:
   *  - The discard pile builds a run of 3 matching colors (Wilds can extend current streak or match chosen color)
   *  - OR the player plays 3 cards of their own color.
   * Unlocks deploying 1 token from Base onto Start square.
   */
  function evaluateAndApplyDeploymentCombo(state, player, card, resolvedColor) {
    if (state.gameMode === 'simple') {
      if (resolvedColor === player.color) {
        const baseToken = player.tokens.find((t) => t.status === 'base');
        if (baseToken) {
          baseToken.status = 'active';
          baseToken.progress = 0;
          baseToken.shields = 1;
          addLog(state, player.color, `${player.name} played ${formatCardName(card)} and brought a piece out!`);
          return baseToken;
        }
      }
      return null;
    }

    // Full Hybrid Mode: 3-Color Discard Combo OR 3 Own-Color Combo
    // 1. Update shared discard streak
    // Note: Wild cards count as any color toward the 3-card combo!
    // If Wild is played during an active streak and the player picks a different color,
    // if resolvedColor === streak.color it extends; if streak.count === 2 and card is Wild,
    // Wild can complete the 3/3 combo as a wild color!
    let sharedTriggered = false;
    if (card.color === 'wild' && state.comboStreak.count > 0 && resolvedColor !== state.comboStreak.color) {
      // Wild counts as matching color if it completes a 2->3 streak, otherwise starts new color streak
      if (state.comboStreak.count + 1 >= C.COMBO_THRESHOLD) {
        sharedTriggered = true;
        state.comboStreak = { color: resolvedColor, count: 0 };
      } else {
        state.comboStreak = { color: resolvedColor, count: 1 };
      }
    } else if (state.comboStreak.color === resolvedColor) {
      state.comboStreak.count += 1;
      if (state.comboStreak.count >= C.COMBO_THRESHOLD) {
        sharedTriggered = true;
        state.comboStreak.count = 0;
      }
    } else {
      state.comboStreak = { color: resolvedColor, count: 1 };
    }

    // 2. Update player's own-color combo (playing 3 cards of their own color, Wilds choosing their color count)
    let ownTriggered = false;
    if (resolvedColor === player.color) {
      player.ownColorCombo += 1;
      if (player.ownColorCombo >= C.COMBO_THRESHOLD) {
        ownTriggered = true;
        player.ownColorCombo = 0;
      }
    }

    if (sharedTriggered || ownTriggered) {
      const baseToken = player.tokens.find((t) => t.status === 'base');
      if (baseToken) {
        baseToken.status = 'active';
        baseToken.progress = 0;
        baseToken.shields = C.INITIAL_SHIELDS;
        const reason = sharedTriggered && ownTriggered
          ? 'a double color streak'
          : sharedTriggered
          ? 'a 3-card color streak'
          : `3 ${player.color.charAt(0).toUpperCase() + player.color.slice(1)} cards`;
        addLog(state, player.color, `${player.name} got ${reason} and brought a piece out!`);
        return baseToken;
      } else {
        addLog(state, player.color, `${player.name} hit a 3-color combo (all pieces are already out).`);
      }
    }
    return null;
  }

  function getActivePlayerCount(state) {
    return state.players.filter((p) => p.occupied !== false).length;
  }

  function getNextActivePlayerIndex(state, fromIndex, stepCount) {
    const steps = typeof stepCount === 'number' ? stepCount : 1;
    let idx = fromIndex;
    let remaining = steps;
    let guard = 0;
    while (remaining > 0 && guard < 16) {
      idx = ((idx + state.turnDirection) % 4 + 4) % 4;
      if (state.players[idx] && state.players[idx].occupied !== false) {
        remaining -= 1;
      }
      guard += 1;
    }
    return idx;
  }

  function advanceTurn(state, steps, skipHandoff) {
    const count = typeof steps === 'number' ? steps : 1;
    // Decrement reverse-movement round counter only when turn passes forward/around
    if (count > 0 && state.reverseMoveTurnsLeft > 0) {
      state.reverseMoveTurnsLeft = Math.max(0, state.reverseMoveTurnsLeft - 1);
    }

    state.currentPlayerIndex = getNextActivePlayerIndex(
      state,
      state.currentPlayerIndex,
      count
    );
    state.turnCount += 1;
    state.drawnCardId = null;
    state.pendingPlay = null;

    // Refill hand if a player somehow emptied their hand without winning the Ludo board
    const nextPlayer = getCurrentPlayer(state);
    if (nextPlayer.hand.length === 0) {
      const refill = drawCardsFromDeck(state, C.INITIAL_HAND_SIZE);
      nextPlayer.hand.push(...refill);
      addLog(state, nextPlayer.color, `${nextPlayer.name} ran out of cards and drew ${refill.length} new ones.`);
    }

    state.phase = skipHandoff ? 'playing' : 'handoff';
  }

  function checkWinner(state, player) {
    if (player.occupied === false || player.tokens.length === 0) return false;
    if (player.tokens.every((t) => t.status === 'finished')) {
      state.winnerId = player.id;
      state.phase = 'gameover';
      state.pendingPlay = null;
      state.pendingOverload = null;
      state.pendingHandClear = null;
      state.unoWindow = null;
      state.pendingDrawCount = 0;
      state.pendingDrawTier = null;
      addLog(state, player.color, `${player.name} got all 4 pieces home and wins!`);
      return true;
    }
    return false;
  }

  function runContinuation(state, continuation) {
    if (!continuation || continuation.nextAction === 'resume_playing') {
      state.phase = 'playing';
      return { ok: true, nextStep: 'resume_playing' };
    }
    const steps =
      typeof continuation.nextTurnSteps === 'number' ? continuation.nextTurnSteps : 1;
    advanceTurn(state, steps, continuation.nextTurnSkipHandoff);
    return { ok: true, nextStep: 'turn_ended' };
  }

  /**
   * Overload Penalty (runs after draw & turn resolution):
   * - If hand.length > 8 and player has >= 1 active board token: lose 1 shield
   *   (auto-select if 1 token, otherwise enter 'overload_shield' prompt).
   * - If hand.length > 8 and player has 0 active board tokens: randomly burn 2 cards
   *   face-down into burnPile (never discardPile).
   */
  function checkAndApplyOverload(state, player, continuation) {
    if (!player || player.hand.length <= C.OVERLOAD_LIMIT) {
      return runContinuation(state, continuation);
    }

    const now = typeof continuation.nowMs === 'number' ? continuation.nowMs : Date.now();
    const activeTokens = getActiveBoardTokens(player);
    if (activeTokens.length === 0) {
      const handCountBefore = player.hand.length;
      const toBurn = Math.min(C.OVERLOAD_BURN_COUNT, player.hand.length);
      const burned = [];
      for (let i = 0; i < toBurn; i++) {
        const idx = Math.floor((state.rng || Math.random)() * player.hand.length);
        const removed = player.hand.splice(idx, 1)[0];
        state.burnPile.push(removed);
        burned.push(removed);
      }
      if (player.hand.length > 1) {
        delete state.unoCalledBy[player.id];
      }
      state.lastOverloadEvent = {
        playerId: player.id,
        playerName: player.name,
        kind: 'burn',
        count: burned.length,
        ts: now,
      };
      addLog(
        state,
        player.color,
        `${player.name} was overloaded (${handCountBefore}/${C.OVERLOAD_LIMIT}) with no pieces on the board and burned ${burned.length} random card${burned.length === 1 ? '' : 's'}.`
      );
      runContinuation(state, continuation);
      return { ok: true, overloaded: true, kind: 'burn', burnedCount: burned.length };
    }

    if (activeTokens.length === 1) {
      const tok = activeTokens[0];
      const hit = applyDamageToToken(state, 'Overload', `(${player.hand.length}/${C.OVERLOAD_LIMIT} cards)`, tok);
      state.lastOverloadEvent = {
        playerId: player.id,
        playerName: player.name,
        kind: 'shield',
        tokenId: tok.id,
        knockedBack: hit.knockedBack,
        ts: now,
      };
      runContinuation(state, continuation);
      return { ok: true, overloaded: true, kind: 'shield', autoSelected: true, tokenId: tok.id };
    }

    state.pendingOverload = {
      playerId: player.id,
      handCount: player.hand.length,
      nextAction: continuation.nextAction,
      nextTurnSteps: typeof continuation.nextTurnSteps === 'number' ? continuation.nextTurnSteps : 1,
      nextTurnSkipHandoff: Boolean(continuation.nextTurnSkipHandoff),
    };
    state.phase = 'overload_shield';
    addLog(
      state,
      player.color,
      `${player.name} is overloaded (${player.hand.length}/${C.OVERLOAD_LIMIT}) — choose a piece to lose 1 shield.`
    );
    return { ok: true, overloaded: true, kind: 'choose_shield', nextStep: 'overload_shield' };
  }

  function resolveOverloadShield(state, playerId, tokenId, nowMs) {
    if (state.phase !== 'overload_shield' || !state.pendingOverload) {
      return { ok: false, error: 'No overload penalty pending' };
    }
    if (state.pendingOverload.playerId !== playerId) {
      return { ok: false, error: 'Waiting for another player to resolve overload' };
    }
    const player = state.players[playerId];
    const activeTokens = getActiveBoardTokens(player);
    const targetToken = activeTokens.find((t) => t.id === tokenId);
    if (!targetToken) {
      return { ok: false, error: 'Select one of your active pieces on the board' };
    }

    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const handCount = state.pendingOverload.handCount;
    const hit = applyDamageToToken(state, 'Overload', `(${handCount}/${C.OVERLOAD_LIMIT} cards)`, targetToken);
    state.lastOverloadEvent = {
      playerId: player.id,
      playerName: player.name,
      kind: 'shield',
      tokenId: targetToken.id,
      knockedBack: hit.knockedBack,
      ts: now,
    };
    const cont = {
      nextAction: state.pendingOverload.nextAction,
      nextTurnSteps: state.pendingOverload.nextTurnSteps,
      nextTurnSkipHandoff: state.pendingOverload.nextTurnSkipHandoff,
    };
    state.pendingOverload = null;
    return runContinuation(state, cont);
  }

  /**
   * Unified turn completion pipeline:
   * 1. Win check FIRST (winning on last card skips Hand Clear & UNO/CAUGHT)
   * 2. UNO window update (if cardPlayed)
   * 3. Hand Clear bonus & 5-card refill (if cardPlayed && hand === 0)
   * 4. Overload penalty check (if hand > 8)
   * 5. Advance turn
   */
  function finishPlayerTurn(state, player, nextTurnSteps, skipHandoff, opts) {
    const options = opts || {};
    const cardPlayed = options.cardPlayed !== false;
    const steps = typeof nextTurnSteps === 'number' ? nextTurnSteps : 1;
    const now = typeof options.nowMs === 'number' ? options.nowMs : Date.now();

    // 1. Always evaluate Win condition before Hand Clear or UNO/CAUGHT
    if (checkWinner(state, player)) {
      return { ok: true, finishedGame: true };
    }

    // 2. Update UNO window
    if (cardPlayed) {
      // Playing a card closes any previous opponent's catch window
      if (state.unoWindow && state.unoWindow.playerId !== player.id) {
        state.unoWindow = null;
      }
      if (player.hand.length === 1) {
        if (!state.unoCalledBy[player.id]) {
          const deadline = now + C.UNO_WINDOW_MS;
          state.unoWindow = {
            playerId: player.id,
            expiresAt: deadline,
            unoDeadlineTs: deadline,
          };
        } else {
          state.unoWindow = null;
        }
      } else if (player.hand.length > 1) {
        delete state.unoCalledBy[player.id];
      }
    } else if (state.unoWindow && state.unoWindow.playerId !== player.id) {
      // Non-play turn resolution closes stale window as well
      state.unoWindow = null;
    }

    // 3. Hand Clear Bonus & Refill when a player plays their last card
    if (cardPlayed && player.hand.length === 0) {
      state.pendingPlay = null;
      delete state.unoCalledBy[player.id];
      if (state.unoWindow && state.unoWindow.playerId === player.id) {
        state.unoWindow = null;
      }

      if (state.unoPenaltyApplied[player.id]) {
        delete state.unoPenaltyApplied[player.id];
        const refill = drawCardsFromDeck(state, C.INITIAL_HAND_SIZE);
        player.hand.push(...refill);
        addLog(
          state,
          player.color,
          `${player.name} cleared their hand (bonus forfeited after being CAUGHT) and drew ${refill.length} cards.`
        );
        return checkAndApplyOverload(state, player, {
          nextAction: 'advance_turn',
          nextTurnSteps: steps,
          nextTurnSkipHandoff: Boolean(skipHandoff),
          nowMs: now,
        });
      }

      state.pendingHandClear = {
        playerId: player.id,
        nextTurnSteps: steps,
        nextTurnSkipHandoff: Boolean(skipHandoff),
        step: 'choose_bonus',
      };
      state.phase = 'hand_clear_bonus';
      addLog(state, player.color, `${player.name} cleared their hand! Choose a Hand Clear bonus.`);
      return { ok: true, nextStep: 'hand_clear_bonus' };
    }

    // 4. Overload penalty check, then advance turn
    return checkAndApplyOverload(state, player, {
      nextAction: 'advance_turn',
      nextTurnSteps: steps,
      nextTurnSkipHandoff: Boolean(skipHandoff),
      nowMs: now,
    });
  }

  function refillAndFinishHandClear(state, player, pending, nowMs) {
    const refill = drawCardsFromDeck(state, C.INITIAL_HAND_SIZE);
    player.hand.push(...refill);
    delete state.unoCalledBy[player.id];
    delete state.unoPenaltyApplied[player.id];
    addLog(state, player.color, `${player.name} refilled with ${refill.length} fresh cards.`);
    state.pendingHandClear = null;
    return checkAndApplyOverload(state, player, {
      nextAction: 'advance_turn',
      nextTurnSteps: typeof pending.nextTurnSteps === 'number' ? pending.nextTurnSteps : 1,
      nextTurnSkipHandoff: Boolean(pending.nextTurnSkipHandoff),
      nowMs: typeof nowMs === 'number' ? nowMs : Date.now(),
    });
  }

  function chooseHandClearBonus(state, choice, tokenId, nowMs) {
    if (state.phase !== 'hand_clear_bonus' || !state.pendingHandClear) {
      return { ok: false, error: 'No Hand Clear bonus pending' };
    }
    const pending = state.pendingHandClear;
    const player = state.players[pending.playerId];
    const hcOpts = getHandClearOptions(state, player.id);
    const maxShields = getMaxShields(state);

    if (choice === 'deploy') {
      const baseToken = player.tokens.find((t) => t.status === 'base');
      if (baseToken) {
        baseToken.status = 'active';
        baseToken.progress = 0;
        baseToken.shields = maxShields;
        addLog(
          state,
          player.color,
          `${player.name} cleared their hand and brought a piece out onto start!`
        );
        return refillAndFinishHandClear(state, player, pending, nowMs);
      }
      // Graceful fallback if all 4 pieces are already out: advance a piece +5
      return chooseHandClearBonus(state, 'advance', tokenId, nowMs);
    }

    if (choice === 'kill_leads' || choice === 'strike') {
      let killedCount = 0;
      const victimNames = [];
      for (const opp of state.players) {
        if (opp.id === player.id || opp.occupied === false) continue;
        const vuln = opp.tokens.filter(
          (t) =>
            t.status === 'active' &&
            t.progress >= 0 &&
            t.progress <= C.MAX_OUTER_PROGRESS &&
            !isTrackIndexSafe(getGlobalTrackIndex(opp.startTrackIndex, t.progress))
        );
        if (vuln.length === 0) continue;
        vuln.sort((a, b) => b.progress - a.progress);
        const lead = vuln[0];
        lead.status = 'base';
        lead.progress = -1;
        lead.shields = maxShields;
        killedCount += 1;
        victimNames.push(opp.name);
      }
      if (killedCount > 0) {
        addLog(
          state,
          player.color,
          `${player.name} cleared their hand and sent ${victimNames.join(', ')}'s lead piece${killedCount === 1 ? '' : 's'} back to base!`
        );
      } else {
        addLog(
          state,
          player.color,
          `${player.name} cleared their hand (all opponents' lead pieces were safe).`
        );
      }
      return refillAndFinishHandClear(state, player, pending, nowMs);
    }

    if (choice === 'advance') {
      // Sub-choice explicitly provided: deploy from base
      if (tokenId === 'deploy') {
        const baseToken = player.tokens.find((t) => t.status === 'base');
        if (!baseToken) return { ok: false, error: 'No pieces left in base to deploy' };
        baseToken.status = 'active';
        baseToken.progress = 0;
        baseToken.shields = maxShields;
        addLog(state, player.color, `${player.name} picked Hand Clear Advance and brought a piece out!`);
        return refillAndFinishHandClear(state, player, pending, nowMs);
      }

      // Sub-choice explicitly provided: move active token +5
      if (tokenId) {
        const tok = player.tokens.find((t) => t.id === tokenId);
        if (!tok) return { ok: false, error: 'Piece not found' };
        const calc = computeMoveTarget(state, tok, C.HAND_CLEAR_ADVANCE_STEPS);
        if (!calc.valid) return { ok: false, error: 'That piece cannot move 5 spaces' };
        tok.progress = calc.targetProgress;
        if (calc.targetProgress === C.FINISH_PROGRESS) {
          tok.status = 'finished';
          addLog(state, player.color, `${player.name} used Hand Clear +5 to get a piece home!`);
          if (checkWinner(state, player)) {
            return { ok: true, finishedGame: true };
          }
        } else {
          if (tok.progress <= C.MAX_OUTER_PROGRESS) {
            const destIdx = getGlobalTrackIndex(player.startTrackIndex, tok.progress);
            if (!isTrackIndexSafe(destIdx)) {
              for (const opp of state.players) {
                if (opp.id === player.id) continue;
                const victim = opp.tokens.find(
                  (t) =>
                    t.status === 'active' &&
                    t.progress <= C.MAX_OUTER_PROGRESS &&
                    getGlobalTrackIndex(opp.startTrackIndex, t.progress) === destIdx
                );
                if (victim) {
                  applyDamageToToken(state, player.name, 'Hand Clear +5', victim);
                  pending.nextTurnSteps = 0;
                  addLog(
                    state,
                    player.color,
                    `${player.name} gets a bonus turn for hitting ${opp.name}!`
                  );
                  break;
                }
              }
            }
          }
          addLog(state, player.color, `${player.name} used Hand Clear Advance (+5 spaces).`);
        }
        return refillAndFinishHandClear(state, player, pending, nowMs);
      }

      // Auto-resolve if only 1 option exists, else open choose_advance step
      if (hcOpts.canDeploy && hcOpts.movableTokenIds.length === 0) {
        return chooseHandClearBonus(state, 'advance', 'deploy', nowMs);
      }
      if (!hcOpts.canDeploy && hcOpts.movableTokenIds.length === 1) {
        return chooseHandClearBonus(state, 'advance', hcOpts.movableTokenIds[0], nowMs);
      }
      if (!hcOpts.canDeploy && hcOpts.movableTokenIds.length === 0) {
        addLog(state, player.color, `${player.name} cleared their hand (no valid advance moves).`);
        return refillAndFinishHandClear(state, player, pending, nowMs);
      }
      pending.step = 'choose_advance';
      return { ok: true, nextStep: 'choose_advance' };
    }

    if (choice === 'shield_strike') {
      if (hcOpts.hasShieldTargets && !hcOpts.hasStrikeTargets) {
        return chooseHandClearBonus(state, 'shield', undefined, nowMs);
      }
      if (!hcOpts.hasShieldTargets && hcOpts.hasStrikeTargets) {
        return chooseHandClearBonus(state, 'strike', undefined, nowMs);
      }
      if (!hcOpts.hasShieldTargets && !hcOpts.hasStrikeTargets) {
        addLog(state, player.color, `${player.name} picked Shield / Strike (no targets available).`);
        return refillAndFinishHandClear(state, player, pending, nowMs);
      }
      pending.step = 'choose_shield_strike';
      return { ok: true, nextStep: 'choose_shield_strike' };
    }

    if (choice === 'shield') {
      const active = getActiveBoardTokens(player);
      let restored = 0;
      for (const tok of active) {
        if (tok.shields < maxShields) {
          tok.shields = Math.min(maxShields, tok.shields + 1);
          restored += 1;
        }
      }
      addLog(
        state,
        player.color,
        `${player.name} used Hand Clear Shield and restored +1 shield to ${restored} piece${restored === 1 ? '' : 's'}.`
      );
      return refillAndFinishHandClear(state, player, pending, nowMs);
    }

    return { ok: false, error: 'Invalid Hand Clear bonus choice' };
  }

  /**
   * Resolve an active +2 / Wild +4 draw stack (Take +N) and lose turn.
   */
  function resolvePendingDraw(state, options) {
    const opts = options || {};
    if (state.phase !== 'playing' || state.pendingDrawCount <= 0) {
      return { ok: false, error: 'No pending draw chain to take' };
    }
    const player = getCurrentPlayer(state);
    const drawCount = state.pendingDrawCount;
    const drawn = drawCardsFromDeck(state, drawCount);
    player.hand.push(...drawn);

    state.pendingDrawCount = 0;
    state.pendingDrawTier = null;
    if (player.hand.length > 1) {
      delete state.unoCalledBy[player.id];
    }

    setLastMove(state, player, null, `drew ${drawn.length} cards`);
    addLog(
      state,
      player.color,
      `${player.name} drew ${drawn.length} card${drawn.length === 1 ? '' : 's'} from the draw stack and lost a turn.`
    );

    return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
      cardPlayed: false,
      nowMs: opts.nowMs,
    });
  }

  /**
   * Call UNO! Allowed when holding 2 cards (pre-arm) or 1 card (within 5s window).
   */
  function callUno(state, playerId, nowMs) {
    if (state.phase === 'gameover') return { ok: false, error: 'Game is over' };
    const player = state.players[playerId];
    if (!player || player.occupied === false) return { ok: false, error: 'Player not found' };
    if (player.hand.length !== 2 && player.hand.length !== 1) {
      return { ok: false, error: 'You can only call UNO with 1 or 2 cards left' };
    }
    const now = nowMs !== undefined ? nowMs : Date.now();
    const deadline = state.unoWindow
      ? (state.unoWindow.unoDeadlineTs ?? state.unoWindow.expiresAt)
      : null;
    if (
      player.hand.length === 1 &&
      state.unoWindow &&
      state.unoWindow.playerId === playerId &&
      typeof deadline === 'number' &&
      now > deadline
    ) {
      return { ok: false, error: 'The 5-second UNO window has passed' };
    }
    state.unoCalledBy[playerId] = true;
    if (state.unoWindow && state.unoWindow.playerId === playerId) {
      state.unoWindow = null;
    }
    state.lastUnoEvent = {
      kind: 'called',
      playerId,
      playerName: player.name,
      preArmed: player.hand.length === 2,
      ts: now,
    };
    addLog(
      state,
      player.color,
      player.hand.length === 2
        ? `${player.name} armed UNO!`
        : `${player.name} called UNO!`
    );
    return { ok: true, preArmed: player.hand.length === 2 };
  }

  /**
   * Trigger CAUGHT! against an opponent sitting at 1 card who hasn't called UNO.
   * First arrival wins; target immediately draws 2 penalty cards and forfeits next Hand Clear bonus.
   */
  function catchUno(state, catcherId, targetId, nowMs) {
    if (state.phase === 'gameover') return { ok: false, error: 'Game is over' };
    if (catcherId === targetId) return { ok: false, error: 'Cannot catch yourself' };
    const catcher = state.players[catcherId];
    const target = state.players[targetId];
    if (!catcher || catcher.occupied === false || !target || target.occupied === false) {
      return { ok: false, error: 'Player not found' };
    }
    if (
      !state.unoWindow ||
      state.unoWindow.playerId !== targetId ||
      target.hand.length !== 1 ||
      state.unoCalledBy[targetId]
    ) {
      return { ok: false, error: `${target.name} cannot be caught right now` };
    }

    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const drawn = drawCardsFromDeck(state, C.UNO_CAUGHT_PENALTY_CARDS);
    target.hand.push(...drawn);
    state.unoPenaltyApplied[targetId] = true;
    delete state.unoCalledBy[targetId];
    state.unoWindow = null;

    state.lastUnoEvent = {
      kind: 'caught',
      catcherId,
      catcherName: catcher.name,
      targetId,
      targetName: target.name,
      drawnCount: drawn.length,
      ts: now,
    };
    addLog(
      state,
      catcher.color,
      `CAUGHT! ${catcher.name} caught ${target.name} without calling UNO — ${target.name} drew ${drawn.length} penalty cards and forfeits their next Hand Clear bonus.`
    );
    return { ok: true, drawnCount: drawn.length };
  }

  function revealHand(state) {
    if (state.phase === 'handoff') {
      state.phase = 'playing';
    }
    return state;
  }

  /**
   * Forced draw when current player has no playable cards.
   */
  function drawCardForTurn(state, skipHandoff, nowMs) {
    if (state.phase !== 'playing') return { ok: false, error: 'Not in playing phase' };
    if (state.pendingDrawCount > 0) {
      return { ok: false, error: 'Take the pending draw stack, stack another draw card, or challenge' };
    }
    const player = getCurrentPlayer(state);
    const playable = getPlayableCards(state);
    if (playable.length > 0) {
      return { ok: false, error: 'You already have playable cards' };
    }

    const drawn = drawCardsFromDeck(state, 1);
    if (drawn.length === 0) {
      setLastMove(state, player, null, 'passed (deck empty)');
      addLog(state, player.color, `${player.name} couldn't play and the deck is empty, passing turn.`);
      finishPlayerTurn(state, player, 1, skipHandoff, { cardPlayed: false, nowMs });
      return { ok: true, drawnCard: null, playable: false };
    }

    const card = drawn[0];
    player.hand.push(card);
    if (player.hand.length > 1) {
      delete state.unoCalledBy[player.id];
    }

    if (isCardPlayable(state, card)) {
      state.drawnCardId = card.id;
      state.phase = 'drawn_decision';
      addLog(state, player.color, `${player.name} drew ${formatCardName(card)} and can play it.`);
      return { ok: true, drawnCard: card, playable: true };
    }

    addLog(state, player.color, `${player.name} drew ${formatCardName(card)}, no match.`);
    state.drawnCardId = card.id;
    state.phase = 'drawn_unplayable';
    return { ok: true, drawnCard: card, playable: false };
  }

  function passAfterDraw(state, skipHandoff, nowMs) {
    if (state.phase !== 'drawn_decision' && state.phase !== 'drawn_unplayable') {
      return { ok: false, error: 'Cannot pass now' };
    }
    const player = getCurrentPlayer(state);
    setLastMove(state, player, null, 'drew a card and passed');
    finishPlayerTurn(state, player, 1, skipHandoff, { cardPlayed: false, nowMs });
    return { ok: true };
  }

  /**
   * Cancelable snapshot helper so players can preview token moves for a card
   * and switch to another card before clicking a token on the board.
   */
  function cloneTurnSnapshot(state) {
    return {
      players: state.players.map((p) => ({
        ...p,
        hand: p.hand.slice(),
        tokens: p.tokens.map((t) => ({ ...t })),
      })),
      discardPile: state.discardPile.slice(),
      burnPile: state.burnPile.slice(),
      activeColor: state.activeColor,
      comboStreak: { ...state.comboStreak },
      logs: state.logs.slice(),
      phase: state.phase,
      drawnCardId: state.drawnCardId,
      lastMove: state.lastMove ? { ...state.lastMove } : null,
      pendingDrawCount: state.pendingDrawCount,
      pendingDrawTier: state.pendingDrawTier,
      unoCalledBy: { ...state.unoCalledBy },
      unoPenaltyApplied: { ...state.unoPenaltyApplied },
      unoWindow: state.unoWindow ? { ...state.unoWindow } : null,
    };
  }

  /**
   * Begin playing a card from the current player's hand.
   * For Wild / Wild4, enters 'choose_color'.
   * For colored cards, immediately discards, checks 3-color combo, and either resolves or prompts for token target.
   */
  function selectCardToPlay(state, cardId, options) {
    const opts = options || {};
    if (state.phase !== 'playing' && state.phase !== 'drawn_decision') {
      return { ok: false, error: 'Cannot play card in current phase' };
    }
    const player = getCurrentPlayer(state);
    const cardIndex = player.hand.findIndex((c) => c.id === cardId);
    if (cardIndex === -1) return { ok: false, error: 'Card not in hand' };

    const card = player.hand[cardIndex];
    if (!isCardPlayable(state, card)) {
      return { ok: false, error: 'Card does not match top discard' };
    }

    if (state.phase === 'drawn_decision' && state.drawnCardId !== cardId) {
      return { ok: false, error: 'You may only play the card you just drew' };
    }

    const needsCancelSnapshot =
      !opts.noSnapshot &&
      card.type !== 'skip' &&
      card.type !== 'reverse' &&
      card.type !== 'draw2';
    const prePlaySnapshot = needsCancelSnapshot ? cloneTurnSnapshot(state) : null;

    // Remove from hand and place on discard pile
    player.hand.splice(cardIndex, 1);
    state.discardPile.push(card);
    state.drawnCardId = null;

    if (card.type === 'wild' || card.type === 'wild4') {
      state.pendingPlay = {
        card,
        playerId: player.id,
        step: 'choose_color',
        chosenColor: null,
        deployedTokenId: null,
        wasStacked: state.pendingDrawCount > 0,
        canCancel: true,
        snapshot: prePlaySnapshot,
      };
      state.phase = 'choose_color';
      return { ok: true, nextStep: 'choose_color' };
    }

    // Colored card
    state.activeColor = card.color;
    const deployedToken = evaluateAndApplyDeploymentCombo(state, player, card, card.color);

    return resolveCardActionAfterColor(
      state,
      player,
      card,
      deployedToken,
      opts.skipHandoff,
      prePlaySnapshot,
      opts.nowMs
    );
  }

  function resolveCardActionAfterColor(state, player, card, deployedToken, skipHandoff, snapshot, nowMs) {
    if (card.type === 'number') {
      if (card.num === 0) {
        if (state.gameMode === 'simple') {
          const baseToken = player.tokens.find((t) => t.status === 'base');
          if (baseToken && !deployedToken) {
            baseToken.status = 'active';
            baseToken.progress = 0;
            baseToken.shields = 1;
            setLastMove(state, player, card, 'brought a piece out');
            addLog(state, player.color, `${player.name} played ${formatCardName(card)} and brought a piece out!`);
            return finishPlayerTurn(state, player, 1, skipHandoff, { cardPlayed: true, nowMs });
          }
          const movable = getMovableTokens(state, player.id, 1);
          if (movable.length === 0) {
            setLastMove(state, player, card, `played ${formatCardName(card)}`);
            addLog(state, player.color, `${player.name} played ${formatCardName(card)}.`);
            return finishPlayerTurn(state, player, 1, skipHandoff, { cardPlayed: true, nowMs });
          }
          state.pendingPlay = {
            card,
            playerId: player.id,
            step: 'move_token',
            steps: 1,
            deployedTokenId: deployedToken ? deployedToken.id : null,
            canCancel: true,
            snapshot,
          };
          state.phase = 'choose_action';
          return { ok: true, nextStep: 'move_token' };
        }

        const { ownOuterTokens, opponentTargets } = getValidZeroSwapPairs(state, player.id);
        if (ownOuterTokens.length === 0 || opponentTargets.length === 0) {
          setLastMove(state, player, card, `played ${formatCardName(card)}`);
          addLog(
            state,
            player.color,
            `${player.name} played ${formatCardName(card)} (no valid outer-track swap targets).`
          );
          return finishPlayerTurn(state, player, 1, skipHandoff, { cardPlayed: true, nowMs });
        }
        state.pendingPlay = {
          card,
          playerId: player.id,
          step: 'swap_select_own',
          ownTokenId: null,
          deployedTokenId: deployedToken ? deployedToken.id : null,
          canCancel: true,
          snapshot,
        };
        state.phase = 'choose_action';
        return { ok: true, nextStep: 'swap_select_own' };
      }

      // 1..9 movement
      const movable = getMovableTokens(state, player.id, card.num);
      if (movable.length === 0) {
        setLastMove(state, player, card, `played ${formatCardName(card)}`);
        addLog(
          state,
          player.color,
          `${player.name} played ${formatCardName(card)} (no eligible token can move ${card.num}).`
        );
        return finishPlayerTurn(state, player, 1, skipHandoff, { cardPlayed: true, nowMs });
      }

      state.pendingPlay = {
        card,
        playerId: player.id,
        step: 'move_token',
        steps: card.num,
        deployedTokenId: deployedToken ? deployedToken.id : null,
        canCancel: true,
        snapshot,
      };
      state.phase = 'choose_action';
      return { ok: true, nextStep: 'move_token' };
    }

    if (card.type === 'skip') {
      const skippedIdx = getNextActivePlayerIndex(state, state.currentPlayerIndex, 1);
      const skippedPlayer = state.players[skippedIdx];
      setLastMove(state, player, card, `skipped ${skippedPlayer.name}`);
      addLog(
        state,
        player.color,
        `${player.name} played ${formatCardName(card)}. ${skippedPlayer.name} loses a turn.`
      );
      return finishPlayerTurn(state, player, 2, skipHandoff, { cardPlayed: true, nowMs });
    }

    if (card.type === 'reverse') {
      state.turnDirection *= -1;
      setLastMove(state, player, card, `played ${formatCardName(card)}`);
      if (state.gameMode === 'simple') {
        const activeCount = getActivePlayerCount(state);
        if (activeCount === 2) {
          addLog(
            state,
            player.color,
            `${player.name} played ${formatCardName(card)} (skips in 2-player).`
          );
          return finishPlayerTurn(state, player, 2, skipHandoff, { cardPlayed: true, nowMs });
        } else {
          addLog(
            state,
            player.color,
            `${player.name} played ${formatCardName(card)} and flipped turn order.`
          );
          return finishPlayerTurn(state, player, 1, skipHandoff, { cardPlayed: true, nowMs });
        }
      }

      if (state.reverseMoveTurnsLeft > 0) {
        // Reversing again restores forward movement immediately
        state.reverseMoveTurnsLeft = 0;
        addLog(
          state,
          player.color,
          `${player.name} played ${formatCardName(card)}. Turn order flipped and pieces move forward again.`
        );
      } else {
        // +1 because advanceTurn decrements by 1 immediately, leaving 1 full round (activeCount turns)
        state.reverseMoveTurnsLeft = getActivePlayerCount(state) + 1;
        addLog(
          state,
          player.color,
          `${player.name} played ${formatCardName(card)}. Turn order flipped and pieces move backward for 1 round.`
        );
      }
      return finishPlayerTurn(state, player, 1, skipHandoff, { cardPlayed: true, nowMs });
    }

    if (card.type === 'draw2') {
      const targetIdx = getNextActivePlayerIndex(state, state.currentPlayerIndex, 1);
      const targetPlayer = state.players[targetIdx];
      const wasStacked = state.pendingDrawCount > 0;
      state.pendingDrawCount += 2;
      state.pendingDrawTier = 'draw2';

      setLastMove(
        state,
        player,
        card,
        wasStacked
          ? `stacked ${formatCardName(card)} (+${state.pendingDrawCount} for ${targetPlayer.name})`
          : `played ${formatCardName(card)} (+${state.pendingDrawCount} for ${targetPlayer.name})`
      );
      addLog(
        state,
        player.color,
        wasStacked
          ? `${player.name} stacked ${formatCardName(card)}! ${targetPlayer.name} now faces +${state.pendingDrawCount}.`
          : `${player.name} played ${formatCardName(card)}. ${targetPlayer.name} must take +${state.pendingDrawCount} or stack.`
      );
      return finishPlayerTurn(state, player, 1, skipHandoff, { cardPlayed: true, nowMs });
    }

    return { ok: false, error: 'Unknown card type' };
  }

  function chooseWildColor(state, chosenColor, options) {
    const opts = options || {};
    if (state.phase !== 'choose_color' || !state.pendingPlay) {
      return { ok: false, error: 'Not choosing Wild color' };
    }
    if (!C.COLORS.includes(chosenColor)) {
      return { ok: false, error: 'Invalid color' };
    }

    const player = state.players[state.pendingPlay.playerId];
    const card = state.pendingPlay.card;
    state.activeColor = chosenColor;

    const deployedToken = evaluateAndApplyDeploymentCombo(state, player, card, chosenColor);
    state.pendingPlay.chosenColor = chosenColor;
    state.pendingPlay.deployedTokenId = deployedToken ? deployedToken.id : null;

    const cName = chosenColor.charAt(0).toUpperCase() + chosenColor.slice(1);

    if (card.type === 'wild') {
      // Stacking Wild onto an active draw chain: +0, keeps pendingDrawTier, changes active color, passes chain along
      if (state.pendingDrawCount > 0) {
        const targetIdx = getNextActivePlayerIndex(state, state.currentPlayerIndex, 1);
        const targetPlayer = state.players[targetIdx];
        setLastMove(
          state,
          player,
          card,
          `stacked Wild (${cName}, +${state.pendingDrawCount} for ${targetPlayer.name})`
        );
        addLog(
          state,
          chosenColor,
          `${player.name} stacked Wild and switched color to ${cName}! ${targetPlayer.name} still faces +${state.pendingDrawCount}.`
        );
        return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
          cardPlayed: true,
          nowMs: opts.nowMs,
        });
      }

      const movable = getMovableTokens(state, player.id, 1);
      if (movable.length === 0) {
        setLastMove(state, player, card, `played Wild (picked ${cName})`);
        addLog(state, chosenColor, `${player.name} played Wild and picked ${cName}.`);
        return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
          cardPlayed: true,
          nowMs: opts.nowMs,
        });
      }
      state.pendingPlay.step = 'wild_move_optional';
      state.pendingPlay.steps = 1;
      state.pendingPlay.canCancel = false;
      state.pendingPlay.snapshot = null;
      state.phase = 'choose_action';
      return { ok: true, nextStep: 'wild_move_optional' };
    }

    if (card.type === 'wild4') {
      const targetIdx = getNextActivePlayerIndex(state, state.currentPlayerIndex, 1);
      const targetPlayer = state.players[targetIdx];
      const wasStacked = Boolean(state.pendingPlay.wasStacked);
      state.pendingDrawCount += 4;
      state.pendingDrawTier = 'wild4';

      if (state.gameMode === 'simple') {
        setLastMove(
          state,
          player,
          card,
          wasStacked
            ? `stacked Wild +4 (${cName}, +${state.pendingDrawCount})`
            : `played Wild +4 (${cName}, +${state.pendingDrawCount})`
        );
        addLog(
          state,
          chosenColor,
          wasStacked
            ? `${player.name} stacked Wild +4 (${cName})! ${targetPlayer.name} faces +${state.pendingDrawCount}.`
            : `${player.name} played Wild +4 (${cName}). ${targetPlayer.name} must take +${state.pendingDrawCount} or stack.`
        );
        return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
          cardPlayed: true,
          nowMs: opts.nowMs,
        });
      }

      const damageTargets = getValidWild4DamageTargets(state, player.id);
      if (damageTargets.length === 0) {
        setLastMove(
          state,
          player,
          card,
          wasStacked
            ? `stacked Wild +4 (${cName}, +${state.pendingDrawCount})`
            : `played Wild +4 (${cName}, +${state.pendingDrawCount})`
        );
        addLog(
          state,
          chosenColor,
          wasStacked
            ? `${player.name} stacked Wild +4 (${cName})! ${targetPlayer.name} faces +${state.pendingDrawCount}.`
            : `${player.name} played Wild +4 (${cName}). ${targetPlayer.name} must take +${state.pendingDrawCount} or stack.`
        );
        return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
          cardPlayed: true,
          nowMs: opts.nowMs,
        });
      }

      state.pendingPlay.step = 'wild4_damage';
      state.pendingPlay.drawnVictimName = targetPlayer.name;
      state.pendingPlay.drawnCount = state.pendingDrawCount;
      state.pendingPlay.canCancel = false;
      state.pendingPlay.snapshot = null;
      state.phase = 'choose_action';
      return { ok: true, nextStep: 'wild4_damage' };
    }

    return { ok: false, error: 'Invalid pending wild card' };
  }

  function applyDamageToToken(state, attackerName, cardLabel, targetToken) {
    const targetPlayer = state.players[targetToken.playerId];
    targetToken.shields -= 1;

    if (targetToken.shields <= 0) {
      targetToken.status = 'base';
      targetToken.progress = -1;
      targetToken.shields = state.gameMode === 'simple' ? 1 : C.INITIAL_SHIELDS;
      addLog(
        state,
        targetPlayer.color,
        `${attackerName} played ${cardLabel} and sent ${targetPlayer.name}'s piece back to base!`
      );
      return { knockedBack: true, remainingShields: 0 };
    }

    addLog(
      state,
      targetPlayer.color,
      `${attackerName} played ${cardLabel} and hit ${targetPlayer.name}'s piece (${targetToken.shields} shield${targetToken.shields === 1 ? '' : 's'} left).`
    );
    return { knockedBack: false, remainingShields: targetToken.shields };
  }

  function executeTokenAction(state, tokenId, options) {
    const opts = options || {};
    if (state.phase !== 'choose_action' || !state.pendingPlay) {
      return { ok: false, error: 'No pending token action' };
    }

    const pending = state.pendingPlay;
    const player = state.players[pending.playerId];

    // Find token across all players
    let clickedToken = null;
    for (const p of state.players) {
      const found = p.tokens.find((t) => t.id === tokenId);
      if (found) {
        clickedToken = found;
        break;
      }
    }
    if (!clickedToken) return { ok: false, error: 'Token not found' };

    // 1. Standard movement (1..9) or Wild (+1)
    if (pending.step === 'move_token' || pending.step === 'wild_move_optional') {
      if (clickedToken.playerId !== player.id) {
        return { ok: false, error: 'Select one of your own active tokens' };
      }
      const calc = computeMoveTarget(state, clickedToken, pending.steps);
      if (!calc.valid) {
        return { ok: false, error: 'Token cannot make that move' };
      }

      clickedToken.progress = calc.targetProgress;
      const cardDesc =
        pending.card.type === 'wild'
          ? `Wild (${capitalize(pending.chosenColor)})`
          : formatCardName(pending.card);

      if (calc.targetProgress === C.FINISH_PROGRESS) {
        clickedToken.status = 'finished';
        setLastMove(state, player, pending.card, `got a piece home with ${cardDesc}`);
        addLog(state, player.color, `${player.name} played ${cardDesc} and got a piece home!`);
        return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
          cardPlayed: true,
          nowMs: opts.nowMs,
        });
      }

      const bounceNote = calc.bounced ? ' (bounced back)' : '';
      const dirNote = state.reverseMoveTurnsLeft > 0 ? ' (reversed)' : '';

      // Check 3-Life Shield Combat if landing on outer track
      if (clickedToken.progress <= C.MAX_OUTER_PROGRESS) {
        const destTrackIdx = getGlobalTrackIndex(player.startTrackIndex, clickedToken.progress);
        if (!isTrackIndexSafe(destTrackIdx)) {
          const opponentTokensHere = [];
          for (const opp of state.players) {
            if (opp.id === player.id) continue;
            for (const t of opp.tokens) {
              if (t.status !== 'active' || t.progress > C.MAX_OUTER_PROGRESS) continue;
              if (getGlobalTrackIndex(opp.startTrackIndex, t.progress) === destTrackIdx) {
                opponentTokensHere.push(t);
              }
            }
          }
          if (opponentTokensHere.length > 0) {
            // Deduct 1 shield from first opponent token on that square; attacker plays again (Ludo rule)
            const hitRes = applyDamageToToken(state, player.name, cardDesc, opponentTokensHere[0]);
            const victimName = state.players[opponentTokensHere[0].playerId].name;
            setLastMove(
              state,
              player,
              pending.card,
              hitRes.knockedBack
                ? `sent ${victimName}'s piece to base (${cardDesc}) — Play again!`
                : `hit ${victimName}'s piece (${cardDesc}) — Play again!`
            );
            addLog(
              state,
              player.color,
              `${player.name} gets a bonus turn for hitting ${victimName}!`
            );
            const endRes = finishPlayerTurn(state, player, 0, opts.skipHandoff, {
              cardPlayed: true,
              nowMs: opts.nowMs,
            });
            return { ...endRes, combat: true, bonusTurn: true };
          }
        }
      }

      setLastMove(state, player, pending.card, `moved ${pending.steps} with ${cardDesc}`);
      addLog(
        state,
        player.color,
        `${player.name} played ${cardDesc} and moved ${pending.steps}${dirNote}${bounceNote}.`
      );
      return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
        cardPlayed: true,
        nowMs: opts.nowMs,
      });
    }

    // 2. Card 0 Swap - Step 1: pick own outer-track token
    if (pending.step === 'swap_select_own') {
      if (
        clickedToken.playerId !== player.id ||
        clickedToken.status !== 'active' ||
        clickedToken.progress > C.MAX_OUTER_PROGRESS
      ) {
        return { ok: false, error: 'Select one of your active tokens on the outer track' };
      }
      pending.ownTokenId = clickedToken.id;
      pending.step = 'swap_select_opponent';
      return { ok: true, nextStep: 'swap_select_opponent' };
    }

    // 3. Card 0 Swap - Step 2: pick opponent outer-track token (not on Safe square)
    if (pending.step === 'swap_select_opponent') {
      // Allow clicking own outer token to change which own token to swap
      if (
        clickedToken.playerId === player.id &&
        clickedToken.status === 'active' &&
        clickedToken.progress <= C.MAX_OUTER_PROGRESS
      ) {
        pending.ownTokenId = clickedToken.id;
        return { ok: true, nextStep: 'swap_select_opponent' };
      }

      const validTargets = getValidZeroSwapPairs(state, player.id).opponentTargets;
      if (!validTargets.some((t) => t.id === clickedToken.id)) {
        return { ok: false, error: 'Cannot swap with tokens in Home Columns or Safe squares' };
      }

      const ownToken = player.tokens.find((t) => t.id === pending.ownTokenId);
      const oppPlayer = state.players[clickedToken.playerId];

      const ownGlobal = getGlobalTrackIndex(player.startTrackIndex, ownToken.progress);
      const oppGlobal = getGlobalTrackIndex(oppPlayer.startTrackIndex, clickedToken.progress);

      ownToken.progress = (oppGlobal - player.startTrackIndex + 52) % 52;
      clickedToken.progress = (ownGlobal - oppPlayer.startTrackIndex + 52) % 52;

      setLastMove(state, player, pending.card, `swapped with ${oppPlayer.name}`);
      addLog(
        state,
        player.color,
        `${player.name} played ${formatCardName(pending.card)} and swapped places with ${oppPlayer.name}!`
      );
      return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
        cardPlayed: true,
        nowMs: opts.nowMs,
      });
    }

    // 4. Wild Draw Four - pick opponent token to deal 1 shield damage
    if (pending.step === 'wild4_damage') {
      const validTargets = getValidWild4DamageTargets(state, player.id);
      if (!validTargets.some((t) => t.id === clickedToken.id)) {
        return { ok: false, error: 'Select a vulnerable opponent token outside Safe squares and Home Columns' };
      }

      const cName = capitalize(pending.chosenColor);
      const victimPlayer = state.players[clickedToken.playerId];
      clickedToken.shields -= 1;

      if (clickedToken.shields <= 0) {
        clickedToken.status = 'base';
        clickedToken.progress = -1;
        clickedToken.shields = C.INITIAL_SHIELDS;
        addLog(
          state,
          pending.chosenColor,
          `${player.name} played Wild +4 (${cName}). ${pending.drawnVictimName} faces +${pending.drawnCount}, and ${victimPlayer.name}'s piece went back to base!`
        );
      } else {
        addLog(
          state,
          pending.chosenColor,
          `${player.name} played Wild +4 (${cName}). ${pending.drawnVictimName} faces +${pending.drawnCount}, and ${victimPlayer.name}'s piece has ${clickedToken.shields} shield${clickedToken.shields === 1 ? '' : 's'} left.`
        );
      }

      setLastMove(state, player, pending.card, `played Wild +4 (${cName}) & hit ${victimPlayer.name}`);
      return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
        cardPlayed: true,
        nowMs: opts.nowMs,
      });
    }

    return { ok: false, error: 'Unhandled action step' };
  }

  function skipWildMove(state, options) {
    const opts = options || {};
    if (
      state.phase !== 'choose_action' ||
      !state.pendingPlay ||
      state.pendingPlay.step !== 'wild_move_optional'
    ) {
      return { ok: false, error: 'Not in optional Wild move step' };
    }
    const player = state.players[state.pendingPlay.playerId];
    const cName = capitalize(state.pendingPlay.chosenColor);
    setLastMove(state, player, state.pendingPlay.card, `played Wild (picked ${cName})`);
    addLog(state, state.pendingPlay.chosenColor, `${player.name} played Wild and picked ${cName}.`);
    return finishPlayerTurn(state, player, 1, opts.skipHandoff, {
      cardPlayed: true,
      nowMs: opts.nowMs,
    });
  }

  /**
   * Cancel a pending card selection before committing a token action or Wild color.
   */
  function cancelPendingPlay(state) {
    if (!state.pendingPlay || !state.pendingPlay.canCancel || !state.pendingPlay.snapshot) {
      return { ok: false, error: 'Cannot cancel at this step' };
    }
    const snap = state.pendingPlay.snapshot;
    state.players = snap.players;
    state.discardPile = snap.discardPile;
    if (snap.burnPile) state.burnPile = snap.burnPile;
    state.activeColor = snap.activeColor;
    state.comboStreak = snap.comboStreak;
    state.logs = snap.logs;
    state.phase = snap.phase;
    state.drawnCardId = snap.drawnCardId;
    state.lastMove = snap.lastMove || null;
    if (snap.pendingDrawCount !== undefined) state.pendingDrawCount = snap.pendingDrawCount;
    if (snap.pendingDrawTier !== undefined) state.pendingDrawTier = snap.pendingDrawTier;
    if (snap.unoCalledBy) state.unoCalledBy = snap.unoCalledBy;
    if (snap.unoPenaltyApplied) state.unoPenaltyApplied = snap.unoPenaltyApplied;
    if (snap.unoWindow !== undefined) state.unoWindow = snap.unoWindow;
    state.pendingPlay = null;
    return { ok: true };
  }

  function wouldColorTriggerCombo(state, player, card, resolvedColor) {
    if (state.gameMode === 'simple') {
      return resolvedColor === player.color && player.tokens.some((t) => t.status === 'base');
    }
    const sharedWould =
      (card.color === 'wild' && state.comboStreak.count > 0 && resolvedColor !== state.comboStreak.color
        ? state.comboStreak.count + 1 >= C.COMBO_THRESHOLD
        : state.comboStreak.color === resolvedColor && state.comboStreak.count + 1 >= C.COMBO_THRESHOLD);
    const ownWould = resolvedColor === player.color && player.ownColorCombo + 1 >= C.COMBO_THRESHOLD;
    return (sharedWould || ownWould) && player.tokens.some((t) => t.status === 'base');
  }

  function capitalize(str) {
    return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
  }

  const exportsObj = {
    createDeck,
    shuffle,
    createInitialState,
    formatCardName,
    getTopDiscard,
    getCurrentPlayer,
    isCardPlayable,
    getActiveBoardTokens,
    getHandClearOptions,
    getCatchablePlayerIds,
    getPlayableCards,
    getGlobalTrackIndex,
    isTokenOnSafeSquare,
    isTrackIndexSafe,
    computeMoveTarget,
    getMovableTokens,
    getValidZeroSwapPairs,
    getValidWild4DamageTargets,
    revealHand,
    drawCardForTurn,
    passAfterDraw,
    resolvePendingDraw,
    resolveOverloadShield,
    chooseHandClearBonus,
    callUno,
    catchUno,
    selectCardToPlay,
    chooseWildColor,
    executeTokenAction,
    skipWildMove,
    cancelPendingPlay,
    wouldColorTriggerCombo,
  };

  root.LudoUnoEngine = exportsObj;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
