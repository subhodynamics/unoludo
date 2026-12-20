'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/constants.js');
const E = require('../js/engine.js');

function deterministicRng() {
  let seed = 1337;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

test('winning on the last card skips Hand Clear and UNO/CAUGHT', () => {
  const state = E.createInitialState({ rng: deterministicRng(), skipHandoff: true });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '2', num: 2, label: '2' }];

  // Red has 3 tokens finished, 1 active at progress 54, and 1 card left (Red 2)
  state.players[0].tokens[0].status = 'active';
  state.players[0].tokens[0].progress = 54;
  for (let i = 1; i <= 3; i++) {
    state.players[0].tokens[i].status = 'finished';
    state.players[0].tokens[i].progress = 56;
  }
  const red2 = { id: 901, color: 'red', type: 'number', value: '2', num: 2, label: '2' };
  state.players[0].hand = [red2];

  E.selectCardToPlay(state, red2.id, { skipHandoff: true });
  const res = E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });

  assert.equal(res.finishedGame, true);
  assert.equal(state.phase, 'gameover');
  assert.equal(state.winnerId, 0);
  assert.equal(state.pendingHandClear, null);
  assert.equal(state.unoWindow, null);
  assert.equal(state.players[0].hand.length, 0);
});

test('overload at 9+ cards with 0 active tokens burns 2 random cards into burnPile and reshuffles back when deck empties', () => {
  const state = E.createInitialState({ rng: deterministicRng(), skipHandoff: true });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '5', num: 5, label: '5' }];

  // Move all of Red's tokens to base (0 active tokens)
  for (const t of state.players[0].tokens) {
    t.status = 'base';
    t.progress = -1;
  }

  // Give Red 10 cards (9 will remain after playing one -> still > 8!)
  const starterPlay = { id: 910, color: 'red', type: 'skip', value: 'skip', num: null, label: 'Skip' };
  const extras = Array.from({ length: 9 }, (_, i) => ({
    id: 920 + i,
    color: 'blue',
    type: 'number',
    value: String((i % 9) + 1),
    num: (i % 9) + 1,
    label: String((i % 9) + 1),
  }));
  state.players[0].hand = [starterPlay, ...extras];

  const discardLenBeforePlay = state.discardPile.length;
  E.selectCardToPlay(state, starterPlay.id, { skipHandoff: true });

  // Only the played card entered discardPile; 2 cards burned into burnPile
  assert.equal(state.discardPile.length, discardLenBeforePlay + 1);
  assert.equal(state.burnPile.length, 2);
  assert.equal(state.players[0].hand.length, 7);

  // Verify burnPile reshuffles back into deck when deck runs out
  state.deck = [];
  state.discardPile = [state.discardPile[state.discardPile.length - 1]]; // only top discard remains
  state.currentPlayerIndex = 1;
  state.phase = 'playing';
  state.pendingDrawCount = 2;
  state.pendingDrawTier = 'draw2';
  const beforeBurn = state.burnPile.length;
  assert.equal(beforeBurn, 2);

  E.resolvePendingDraw(state, { skipHandoff: true });
  assert.equal(state.burnPile.length, 0);
});

test('draw2 -> wild -> wild4 stack totals +6 and changes active color along the chain', () => {
  const state = E.createInitialState({
    rng: deterministicRng(),
    gameMode: 'simple',
    skipHandoff: true,
  });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '3', num: 3, label: '3' }];

  const redPlus2 = { id: 930, color: 'red', type: 'draw2', value: 'draw2', num: null, label: '+2' };
  const hold0 = { id: 931, color: 'yellow', type: 'number', value: '7', num: 7, label: '7' };
  const wildCard = { id: 932, color: 'wild', type: 'wild', value: 'wild', num: null, label: 'Wild' };
  const redNum = { id: 933, color: 'red', type: 'number', value: '4', num: 4, label: '4' };
  const wild4Card = { id: 934, color: 'wild', type: 'wild4', value: 'wild4', num: null, label: '+4' };
  const greenNum = { id: 935, color: 'green', type: 'number', value: '5', num: 5, label: '5' };
  const hold3 = { id: 936, color: 'blue', type: 'number', value: '8', num: 8, label: '8' };

  state.players[0].hand = [redPlus2, hold0];
  state.players[1].hand = [wildCard, redNum];
  state.players[2].hand = [wild4Card, greenNum];
  state.players[3].hand = [hold3];

  // Seat 0 plays draw2 -> Seat 1 faces +2 (tier = 'draw2')
  E.selectCardToPlay(state, redPlus2.id, { skipHandoff: true });
  assert.equal(state.currentPlayerIndex, 1);
  assert.equal(state.pendingDrawCount, 2);
  assert.equal(state.pendingDrawTier, 'draw2');

  // Seat 1 may stack Wild (+0, keeps tier 'draw2'), NOT normal redNum
  assert.equal(E.isCardPlayable(state, wildCard), true);
  assert.equal(E.isCardPlayable(state, redNum), false);
  E.selectCardToPlay(state, wildCard.id, { skipHandoff: true });
  E.chooseWildColor(state, 'blue', { skipHandoff: true });

  assert.equal(state.currentPlayerIndex, 2);
  assert.equal(state.activeColor, 'blue');
  assert.equal(state.pendingDrawCount, 2); // +0 added by Wild
  assert.equal(state.pendingDrawTier, 'draw2'); // tier preserved

  // Seat 2 stacks Wild +4 (+4 -> total +6, tier = 'wild4') and switches color to green
  assert.equal(E.isCardPlayable(state, wild4Card), true);
  assert.equal(E.isCardPlayable(state, greenNum), false);
  E.selectCardToPlay(state, wild4Card.id, { skipHandoff: true });
  E.chooseWildColor(state, 'green', { skipHandoff: true });

  assert.equal(state.currentPlayerIndex, 3);
  assert.equal(state.activeColor, 'green');
  assert.equal(state.pendingDrawCount, 6);
  assert.equal(state.pendingDrawTier, 'wild4');

  // Under wild4 tier, draw2 is rejected while wild (+0) and wild4 (+4) remain accepted
  const testDraw2 = { id: 937, color: 'green', type: 'draw2', value: 'draw2', num: null, label: '+2' };
  const testWild = { id: 938, color: 'wild', type: 'wild', value: 'wild', num: null, label: 'Wild' };
  const testWild4 = { id: 939, color: 'wild', type: 'wild4', value: 'wild4', num: null, label: '+4' };
  assert.equal(E.isCardPlayable(state, testDraw2), false);
  assert.equal(E.isCardPlayable(state, testWild), true);
  assert.equal(E.isCardPlayable(state, testWild4), true);

  // Seat 3 takes +6 cards, skips turn, and resets pendingDrawCount/Tier
  const handBefore = state.players[3].hand.length;
  E.resolvePendingDraw(state, { skipHandoff: true });
  assert.equal(state.players[3].hand.length, handBefore + 6);
  assert.equal(state.pendingDrawCount, 0);
  assert.equal(state.pendingDrawTier, null);
  assert.equal(state.currentPlayerIndex, 0);
});

test('UNO pre-arm, CAUGHT penalty (+2 cards), and skipping next Hand Clear bonus', () => {
  const state = E.createInitialState({
    rng: deterministicRng(),
    gameMode: 'simple',
    skipHandoff: true,
  });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '3', num: 3, label: '3' }];

  // Seat 0 plays down from 2 -> 1 without calling UNO -> Seat 1 catches them
  const s0a = { id: 950, color: 'red', type: 'skip', value: 'skip', num: null, label: 'Skip' };
  const s0b = { id: 951, color: 'red', type: 'number', value: '3', num: 3, label: '3' };
  state.players[0].hand = [s0a, s0b];

  E.selectCardToPlay(state, s0a.id, { skipHandoff: true });
  assert.deepEqual(E.getCatchablePlayerIds(state), [0]);

  const caughtRes = E.catchUno(state, 1, 0);
  assert.equal(caughtRes.ok, true);
  assert.equal(state.players[0].hand.length, 3); // 1 + 2 penalty cards
  assert.equal(state.unoPenaltyApplied[0], true);

  // When Seat 0 later plays their last card, Hand Clear bonus is skipped and they refill 5
  state.currentPlayerIndex = 0;
  state.phase = 'playing';
  state.activeColor = 'red';
  state.players[0].hand = [s0b];
  E.selectCardToPlay(state, s0b.id, { skipHandoff: true });
  E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });

  assert.equal(state.pendingHandClear, null);
  assert.equal(state.players[0].hand.length, C.INITIAL_HAND_SIZE);
  assert.equal(state.unoPenaltyApplied[0], undefined);
});

test('overload with 2+ active tokens waits for choice and removes 1 shield from chosen token', () => {
  const state = E.createInitialState({
    rng: deterministicRng(),
    gameMode: 'hybrid',
    skipHandoff: true,
  });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '3', num: 3, label: '3' }];

  // Seat 0 has 2 active tokens with 3 shields each
  state.players[0].tokens[0].status = 'active';
  state.players[0].tokens[0].progress = 2;
  state.players[0].tokens[1].status = 'active';
  state.players[0].tokens[1].progress = 5;

  const playCard = { id: 960, color: 'red', type: 'skip', value: 'skip', num: null, label: 'Skip' };
  const extras = Array.from({ length: 9 }, (_, i) => ({
    id: 970 + i,
    color: 'green',
    type: 'number',
    value: String((i % 9) + 1),
    num: (i % 9) + 1,
    label: String((i % 9) + 1),
  }));
  state.players[0].hand = [playCard, ...extras];

  E.selectCardToPlay(state, playCard.id, { skipHandoff: true });
  assert.equal(state.phase, 'overload_shield');
  assert.equal(state.pendingOverload.playerId, 0);

  const chosen = state.players[0].tokens[1].id;
  E.resolveOverloadShield(state, 0, chosen);
  assert.equal(state.players[0].tokens[1].shields, 2);
  assert.equal(state.players[0].tokens[0].shields, 3);
  assert.equal(state.phase, 'playing');
  assert.equal(state.currentPlayerIndex, 2); // Skip still advanced by 2
});

function assertDeckConservation(state, stepLabel) {
  const seen = new Set();
  const zones = [
    ...state.deck,
    ...state.discardPile,
    ...state.burnPile,
    ...state.players.flatMap((p) => p.hand),
  ];
  for (const c of zones) {
    assert.equal(
      seen.has(c.id),
      false,
      `Duplicate card id ${c.id} detected at step ${stepLabel}`
    );
    seen.add(c.id);
  }
  assert.equal(
    zones.length,
    108,
    `Expected 108 total cards across deck/discard/burn/hands at step ${stepLabel}, got ${zones.length}`
  );
}

test('108-card zone-conservation invariant holds across 200+ turns in both Simple and Hybrid modes', () => {
  for (const gameMode of ['simple', 'hybrid']) {
    const state = E.createInitialState({
      rng: deterministicRng(),
      gameMode,
      skipHandoff: true,
    });
    assertDeckConservation(state, `${gameMode}:init`);

    let steps = 0;
    while (state.phase !== 'gameover' && steps < 250) {
      steps += 1;
      const cur = E.getCurrentPlayer(state);

      if (state.phase === 'choose_color') {
        E.chooseWildColor(state, C.COLORS[steps % C.COLORS.length], { skipHandoff: true });
      } else if (state.phase === 'choose_action') {
        const pp = state.pendingPlay;
        if (pp && (pp.step === 'move_token' || pp.step === 'wild_move_optional')) {
          const movable = E.getMovableTokens(state, cur.id, pp.steps);
          if (movable.length > 0) {
            E.executeTokenAction(state, movable[0].id, { skipHandoff: true });
          } else if (pp.step === 'wild_move_optional') {
            E.skipWildMove(state, { skipHandoff: true });
          } else {
            assert.fail(`No movable tokens for ${pp.step} at ${gameMode}:${steps}`);
          }
        } else if (pp && pp.step === 'swap_select_own') {
          const pairs = E.getValidZeroSwapPairs(state, cur.id);
          E.executeTokenAction(state, pairs[0].myToken.id, { skipHandoff: true });
        } else if (pp && pp.step === 'swap_select_opp') {
          const pairs = E.getValidZeroSwapPairs(state, cur.id);
          E.executeTokenAction(state, pairs[0].oppToken.id, { skipHandoff: true });
        } else if (pp && pp.step === 'wild4_damage') {
          const targets = E.getValidWild4DamageTargets(state, cur.id);
          E.executeTokenAction(state, targets[0].id, { skipHandoff: true });
        } else {
          assert.fail(`Unexpected choose_action step ${pp && pp.step} at ${gameMode}:${steps}`);
        }
      } else if (state.phase === 'overload_shield' && state.pendingOverload) {
        const ovId = state.pendingOverload.playerId;
        const active = E.getActiveBoardTokens(state.players[ovId]);
        E.resolveOverloadShield(state, ovId, active[0].id);
      } else if (state.phase === 'hand_clear_bonus' && state.pendingHandClear) {
        const hc = state.pendingHandClear;
        if (hc.step === 'choose_advance') {
          const hcOpts = E.getHandClearOptions(state, hc.playerId);
          E.chooseHandClearBonus(
            state,
            'advance',
            hcOpts.canDeploy ? 'deploy' : hcOpts.movableTokenIds[0]
          );
        } else {
          E.chooseHandClearBonus(state, steps % 2 === 0 ? 'kill_leads' : 'deploy');
        }
      } else if (state.phase === 'drawn_decision') {
        const drawnId = state.drawnCardId;
        const playable = E.getPlayableCards(state, cur.id);
        if (drawnId && playable.some((c) => c.id === drawnId)) {
          E.selectCardToPlay(state, drawnId, { skipHandoff: true });
        } else {
          E.passAfterDraw(state, { skipHandoff: true });
        }
      } else if (state.phase === 'playing') {
        if (state.pendingDrawCount > 0) {
          const playable = E.getPlayableCards(state, cur.id);
          if (playable.length > 0) {
            E.selectCardToPlay(state, playable[0].id, { skipHandoff: true });
          } else {
            E.resolvePendingDraw(state, { skipHandoff: true });
          }
        } else {
          const playable = E.getPlayableCards(state, cur.id);
          if (playable.length > 0) {
            E.selectCardToPlay(state, playable[0].id, { skipHandoff: true });
          } else {
            E.drawCardForTurn(state, { skipHandoff: true });
          }
        }
      } else {
        assert.fail(`Unhandled phase ${state.phase} at ${gameMode}:${steps}`);
      }

      // Periodically simulate UNO call or CAUGHT when someone sits at 1 card
      for (const targetId of E.getCatchablePlayerIds(state)) {
        const catcherId = (targetId + 1) % 4;
        if (steps % 2 === 0) {
          E.callUno(state, targetId);
        } else {
          E.catchUno(state, catcherId, targetId);
        }
      }

      assertDeckConservation(state, `${gameMode}:step-${steps}:${state.phase}`);
    }

    assert.ok(steps > 20, `Expected ${gameMode} simulation to run > 20 steps`);
  }
});

test('Hand Clear gives 2 options: kill_leads sends opponents lead pieces to base, deploy brings 1 piece out', () => {
  // 1. Test kill_leads in Hybrid mode (3 shields -> directly knocked back to base)
  const state = E.createInitialState({
    rng: deterministicRng(),
    gameMode: 'hybrid',
    skipHandoff: true,
  });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '3', num: 3, label: '3' }];

  // Seat 1 & 2 each have an exposed lead piece on outer track with full 3 shields
  state.players[1].tokens[0].status = 'active';
  state.players[1].tokens[0].progress = 10;
  state.players[1].tokens[0].shields = 3;
  state.players[2].tokens[0].status = 'active';
  state.players[2].tokens[0].progress = 18;
  state.players[2].tokens[0].shields = 3;

  const lastSkip = { id: 980, color: 'red', type: 'skip', value: 'skip', num: null, label: 'Skip' };
  state.players[0].hand = [lastSkip];
  E.selectCardToPlay(state, lastSkip.id, { skipHandoff: true });
  assert.equal(state.phase, 'hand_clear_bonus');

  const resKill = E.chooseHandClearBonus(state, 'kill_leads');
  assert.equal(resKill.ok, true);
  assert.equal(state.players[1].tokens[0].status, 'base');
  assert.equal(state.players[1].tokens[0].progress, -1);
  assert.equal(state.players[2].tokens[0].status, 'base');
  assert.equal(state.players[2].tokens[0].progress, -1);
  assert.equal(state.players[0].hand.length, C.INITIAL_HAND_SIZE);

  // 2. Test deploy option brings 1 piece out of base onto start (progress 0) + refills 5
  const state2 = E.createInitialState({
    rng: deterministicRng(),
    gameMode: 'simple',
    skipHandoff: true,
  });
  state2.activeColor = 'red';
  state2.discardPile = [{ id: 900, color: 'red', type: 'number', value: '3', num: 3, label: '3' }];
  const lastRev = { id: 981, color: 'red', type: 'reverse', value: 'reverse', num: null, label: 'Reverse' };
  state2.players[0].hand = [lastRev];

  E.selectCardToPlay(state2, lastRev.id, { skipHandoff: true });
  assert.equal(state2.phase, 'hand_clear_bonus');
  const activeBeforeDeploy = state2.players[0].tokens.filter((t) => t.status === 'active').length;
  const resDeploy = E.chooseHandClearBonus(state2, 'deploy');
  assert.equal(resDeploy.ok, true);
  assert.equal(
    state2.players[0].tokens.filter((t) => t.status === 'active').length,
    activeBeforeDeploy + 1
  );
  assert.equal(state2.players[0].hand.length, C.INITIAL_HAND_SIZE);
});
