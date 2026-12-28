'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/constants.js');
const E = require('../js/engine.js');

function deterministicRng() {
  let seed = 42;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

test('standard 108-card deck composition and initial setup', () => {
  const deck = E.createDeck();
  assert.equal(deck.length, 108);
  assert.equal(deck.filter((c) => c.type === 'number' && c.num === 0).length, 4);
  assert.equal(deck.filter((c) => c.type === 'number' && c.num >= 1).length, 72);
  assert.equal(deck.filter((c) => c.type === 'skip').length, 8);
  assert.equal(deck.filter((c) => c.type === 'reverse').length, 8);
  assert.equal(deck.filter((c) => c.type === 'draw2').length, 8);
  assert.equal(deck.filter((c) => c.type === 'wild').length, 4);
  assert.equal(deck.filter((c) => c.type === 'wild4').length, 4);

  const state = E.createInitialState({ rng: deterministicRng(), skipHandoff: true });
  assert.equal(state.players.length, 4);
  assert.equal(state.discardPile.length, 1);
  assert.equal(state.discardPile[0].type, 'number');
  assert.equal(state.deck.length, 108 - 20 - 1);

  for (const p of state.players) {
    assert.equal(p.hand.length, 5);
    assert.equal(p.tokens.filter((t) => t.status === 'active' && t.progress === 0).length, 1);
    assert.equal(p.tokens.filter((t) => t.status === 'base' && t.shields === 3).length, 3);
  }
});

test('3-color combo deploys 1 token from Home Base onto Start square', () => {
  const state = E.createInitialState({ rng: deterministicRng(), skipHandoff: true });
  state.activeColor = 'blue';
  state.discardPile = [{ id: 900, color: 'blue', type: 'number', value: '3', num: 3, label: '3' }];
  state.comboStreak = { color: 'blue', count: 2 };

  // Give Red (seat 0) a Blue Skip card so it finishes the 3/3 Blue combo
  const card = { id: 901, color: 'blue', type: 'skip', value: 'skip', num: null, label: 'Skip' };
  state.players[0].hand = [card];

  const baseBefore = state.players[0].tokens.filter((t) => t.status === 'base').length;
  assert.equal(baseBefore, 3);

  const res = E.selectCardToPlay(state, card.id, { skipHandoff: true });
  assert.equal(res.ok, true);

  const baseAfter = state.players[0].tokens.filter((t) => t.status === 'base').length;
  const activeAfter = state.players[0].tokens.filter((t) => t.status === 'active').length;
  assert.equal(baseAfter, 2);
  assert.equal(activeAfter, 2);
  assert.equal(state.comboStreak.count, 0);
});

test('3-life shield combat deducts shields and knocks back only at 0 shields', () => {
  const state = E.createInitialState({ rng: deterministicRng(), skipHandoff: true });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '5', num: 5, label: '5' }];

  // Put Red token at progress 0 (track 0) and Blue token at Red's progress 5 (track 5, NOT safe!)
  state.players[0].tokens[0].progress = 0;
  state.players[1].tokens[0].status = 'active';
  state.players[1].tokens[0].progress = (0 - 13 + 52 + 5) % 52; // global track 5 -> Blue progress 44
  state.players[1].tokens[0].shields = 2;

  const red5 = { id: 902, color: 'red', type: 'number', value: '5', num: 5, label: '5' };
  const dummyHold = { id: 999, color: 'green', type: 'number', value: '9', num: 9, label: '9' };
  state.players[0].hand = [red5, dummyHold];

  E.selectCardToPlay(state, red5.id, { skipHandoff: true });
  const moveRes = E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });
  assert.equal(moveRes.ok, true);
  assert.equal(moveRes.combat, true);
  assert.equal(moveRes.bonusTurn, true);
  // Hitting a rival grants a bonus turn (same player plays again!)
  assert.equal(state.currentPlayerIndex, 0);
  assert.equal(state.phase, 'playing');
  // Blue had 2 shields -> now 1 shield and remains active on track 5
  assert.equal(state.players[1].tokens[0].shields, 1);
  assert.equal(state.players[1].tokens[0].status, 'active');

  // Hit again right away on bonus turn -> knocked back to Base with shields reset to 3 and another bonus turn
  state.activeColor = 'red';
  state.players[0].tokens[0].progress = 1;
  const red4 = { id: 903, color: 'red', type: 'number', value: '4', num: 4, label: '4' };
  state.players[0].hand = [red4, dummyHold];

  E.selectCardToPlay(state, red4.id, { skipHandoff: true });
  const knockRes = E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });
  assert.equal(knockRes.combat, true);
  assert.equal(knockRes.bonusTurn, true);
  assert.equal(state.currentPlayerIndex, 0);
  assert.equal(state.players[1].tokens[0].status, 'base');
  assert.equal(state.players[1].tokens[0].progress, -1);
  assert.equal(state.players[1].tokens[0].shields, 3);
});

test('Safe squares protect tokens from combat and 0-swap', () => {
  const state = E.createInitialState({ rng: deterministicRng(), skipHandoff: true });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '8', num: 8, label: '8' }];

  // Global track 8 is Star Safe Square; Blue start is 13, so global 8 is Blue progress (8 - 13 + 52) = 47
  state.players[0].tokens[0].progress = 0;
  state.players[1].tokens[0].status = 'active';
  state.players[1].tokens[0].progress = 47;
  state.players[1].tokens[0].shields = 3;

  const red8 = { id: 905, color: 'red', type: 'number', value: '8', num: 8, label: '8' };
  state.players[0].hand = [red8];
  E.selectCardToPlay(state, red8.id, { skipHandoff: true });
  E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });

  // No shield lost on Star Safe Square
  assert.equal(state.players[1].tokens[0].shields, 3);

  // Verify 0-swap cannot target token on Safe square
  const pairs = E.getValidZeroSwapPairs(state, 0);
  assert.equal(pairs.opponentTargets.some((t) => t.id === state.players[1].tokens[0].id), false);
});

test('0 card swaps outer-track positions cleanly', () => {
  const state = E.createInitialState({ rng: deterministicRng(), skipHandoff: true });
  state.activeColor = 'yellow';
  state.discardPile = [{ id: 900, color: 'yellow', type: 'number', value: '2', num: 2, label: '2' }];

  // Red token at progress 4 (global 4), Blue token at Blue progress 4 (global 17)
  state.players[0].tokens[0].progress = 4;
  state.players[1].tokens[0].progress = 4;

  const yellow0 = { id: 906, color: 'yellow', type: 'number', value: '0', num: 0, label: '0' };
  state.players[0].hand = [yellow0];

  E.selectCardToPlay(state, yellow0.id, { skipHandoff: true });
  assert.equal(state.pendingPlay.step, 'swap_select_own');

  E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });
  assert.equal(state.pendingPlay.step, 'swap_select_opponent');

  E.executeTokenAction(state, state.players[1].tokens[0].id, { skipHandoff: true });

  // Red moved to global 17 (Red progress 17); Blue moved to global 4 (Blue progress (4-13+52) = 43)
  assert.equal(E.getGlobalTrackIndex(state.players[0].startTrackIndex, state.players[0].tokens[0].progress), 17);
  assert.equal(E.getGlobalTrackIndex(state.players[1].startTrackIndex, state.players[1].tokens[0].progress), 4);
});

test('Reverse flips turn direction and reverses movement for 1 full round', () => {
  const state = E.createInitialState({ rng: deterministicRng(), skipHandoff: true });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '1', num: 1, label: '1' }];

  const rev = { id: 907, color: 'red', type: 'reverse', value: 'reverse', num: null, label: 'Reverse' };
  const dummyHold = { id: 999, color: 'green', type: 'number', value: '9', num: 9, label: '9' };
  state.players[0].hand = [rev, dummyHold];

  E.selectCardToPlay(state, rev.id, { skipHandoff: true });
  assert.equal(state.turnDirection, -1);
  assert.equal(state.currentPlayerIndex, 3); // Green goes next (counter-clockwise)
  assert.equal(state.reverseMoveTurnsLeft, 4);
  assert.equal(state.lastMove.playerId, 0);
  assert.equal(state.lastMove.card.type, 'reverse');

  // Green moves token backward 3 spaces from progress 10 -> 7
  state.players[3].tokens[0].progress = 10;
  const g3 = { id: 908, color: 'red', type: 'number', value: '3', num: 3, label: '3' };
  state.players[3].hand = [g3];
  E.selectCardToPlay(state, g3.id, { skipHandoff: true });
  E.executeTokenAction(state, state.players[3].tokens[0].id, { skipHandoff: true });
  assert.equal(state.players[3].tokens[0].progress, 7);
});

test('Bounce Back and Exact Finish rules + Win detection', () => {
  const state = E.createInitialState({
    rng: deterministicRng(),
    finishMode: C.FINISH_MODES.BOUNCE,
    skipHandoff: true,
  });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '4', num: 4, label: '4' }];

  // Token at 54, plays 4 -> overshoots 56 by 2 -> bounces back to 54
  state.players[0].tokens[0].progress = 54;
  const red4 = { id: 910, color: 'red', type: 'number', value: '4', num: 4, label: '4' };
  state.players[0].hand = [red4];
  E.selectCardToPlay(state, red4.id, { skipHandoff: true });
  E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });
  assert.equal(state.players[0].tokens[0].progress, 54);
  assert.equal(state.players[0].tokens[0].status, 'active');

  // Exact landing wins when all 4 tokens reach 56
  state.currentPlayerIndex = 0;
  state.phase = 'playing';
  state.activeColor = 'red';
  state.players[0].tokens[1].status = 'finished';
  state.players[0].tokens[1].progress = 56;
  state.players[0].tokens[2].status = 'finished';
  state.players[0].tokens[2].progress = 56;
  state.players[0].tokens[3].status = 'finished';
  state.players[0].tokens[3].progress = 56;

  const red2 = { id: 911, color: 'red', type: 'number', value: '2', num: 2, label: '2' };
  state.players[0].hand = [red2];
  E.selectCardToPlay(state, red2.id, { skipHandoff: true });
  const winRes = E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });
  assert.equal(winRes.finishedGame, true);
  assert.equal(state.phase, 'gameover');
  assert.equal(state.winnerId, 0);
});

test('full 4-bot match simulation completes cleanly without deadlocks', () => {
  const BotAI = require('../lib/bot-ai.js');
  const state = E.createInitialState({
    rng: deterministicRng(),
    finishMode: C.FINISH_MODES.FORGIVING,
    skipHandoff: true,
  });

  let guard = 0;
  while (state.phase !== 'gameover' && guard < 1500) {
    guard++;
    const player = E.getCurrentPlayer(state);
    if (state.phase === 'overload_shield' && state.pendingOverload) {
      const tok = BotAI.chooseBotOverloadToken(state, state.pendingOverload.playerId);
      E.resolveOverloadShield(state, state.pendingOverload.playerId, tok.id);
    } else if (state.phase === 'hand_clear_bonus' && state.pendingHandClear) {
      const pick = BotAI.chooseBotHandClearBonus(state, player.id);
      E.chooseHandClearBonus(state, pick.choice, pick.tokenId);
    } else if (state.phase === 'playing') {
      if (state.pendingDrawCount > 0) {
        const card = BotAI.chooseBotCard(state, player);
        if (card) E.selectCardToPlay(state, card.id, { skipHandoff: true });
        else E.resolvePendingDraw(state, { skipHandoff: true });
      } else {
        const card = BotAI.chooseBotCard(state, player);
        if (card) E.selectCardToPlay(state, card.id, { skipHandoff: true });
        else E.drawCardForTurn(state, true);
      }
    } else if (state.phase === 'drawn_decision') {
      if (state.drawnCardId) E.selectCardToPlay(state, state.drawnCardId, { skipHandoff: true });
      else E.passAfterDraw(state, true);
    } else if (state.phase === 'drawn_unplayable') {
      E.passAfterDraw(state, true);
    } else if (state.phase === 'choose_color') {
      const color = BotAI.pickBestWildColor(state, player);
      E.chooseWildColor(state, color, { skipHandoff: true });
    } else if (state.phase === 'choose_action' && state.pendingPlay) {
      const step = state.pendingPlay.step;
      if (step === 'move_token' || step === 'wild_move_optional') {
        const tok = BotAI.chooseBotMoveToken(state, player.id, state.pendingPlay.steps);
        if (tok) E.executeTokenAction(state, tok.id, { skipHandoff: true });
        else E.skipWildMove(state, { skipHandoff: true });
      } else if (step === 'swap_select_own') {
        const pair = BotAI.chooseBotZeroSwap(state, player.id);
        E.executeTokenAction(state, pair.ownToken.id, { skipHandoff: true });
      } else if (step === 'swap_select_opponent') {
        const pair = BotAI.chooseBotZeroSwap(state, player.id);
        E.executeTokenAction(state, pair.oppToken.id, { skipHandoff: true });
      } else if (step === 'wild4_damage') {
        const target = BotAI.chooseBotWild4Target(state, player.id);
        E.executeTokenAction(state, target.id, { skipHandoff: true });
      }
    }
  }

  assert.equal(state.phase, 'gameover');
  assert.ok(state.winnerId >= 0 && state.winnerId <= 3);
  assert.ok(state.turnCount < 900, `Game took ${state.turnCount} turns`);
});

test('2-player match skips empty seats cleanly and completes without deadlocks', () => {
  const BotAI = require('../lib/bot-ai.js');
  const state = E.createInitialState({
    rng: deterministicRng(),
    finishMode: C.FINISH_MODES.FORGIVING,
    skipHandoff: true,
    playerConfigs: [
      { name: 'Alice', occupied: true, isBot: true },
      { name: 'Empty1', occupied: false, isBot: false },
      { name: 'Bob', occupied: true, isBot: true },
      { name: 'Empty2', occupied: false, isBot: false },
    ],
  });

  assert.equal(state.currentPlayerIndex, 0);
  assert.equal(state.players[1].tokens.length, 0);
  assert.equal(state.players[3].tokens.length, 0);

  // Skip in 2-player game returns turn to seat 0 (skipping seat 2)
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '5', num: 5, label: '5' }];
  const skipCard = { id: 950, color: 'red', type: 'skip', value: 'skip', num: null, label: 'Skip' };
  const dummyHoldA = { id: 997, color: 'green', type: 'number', value: '9', num: 9, label: '9' };
  state.players[0].hand = [skipCard, dummyHoldA];
  E.selectCardToPlay(state, skipCard.id, { skipHandoff: true });
  assert.equal(state.currentPlayerIndex, 0);

  // Reverse in 2-player game advances to seat 2 with 2 reverse-move turns (1 full round)
  const revCard = { id: 951, color: 'red', type: 'reverse', value: 'reverse', num: null, label: 'Reverse' };
  state.players[0].hand = [revCard, dummyHoldA];
  E.selectCardToPlay(state, revCard.id, { skipHandoff: true });
  assert.equal(state.currentPlayerIndex, 2);
  assert.equal(state.reverseMoveTurnsLeft, 2);

  // Simulate rest of 2-player game to completion
  let guard = 0;
  while (state.phase !== 'gameover' && guard < 1500) {
    guard++;
    assert.ok(state.currentPlayerIndex === 0 || state.currentPlayerIndex === 2);
    const player = E.getCurrentPlayer(state);
    if (state.phase === 'overload_shield' && state.pendingOverload) {
      const tok = BotAI.chooseBotOverloadToken(state, state.pendingOverload.playerId);
      E.resolveOverloadShield(state, state.pendingOverload.playerId, tok.id);
    } else if (state.phase === 'hand_clear_bonus' && state.pendingHandClear) {
      const pick = BotAI.chooseBotHandClearBonus(state, player.id);
      E.chooseHandClearBonus(state, pick.choice, pick.tokenId);
    } else if (state.phase === 'playing') {
      if (state.pendingDrawCount > 0) {
        const card = BotAI.chooseBotCard(state, player);
        if (card) E.selectCardToPlay(state, card.id, { skipHandoff: true });
        else E.resolvePendingDraw(state, { skipHandoff: true });
      } else {
        const card = BotAI.chooseBotCard(state, player);
        if (card) E.selectCardToPlay(state, card.id, { skipHandoff: true });
        else E.drawCardForTurn(state, true);
      }
    } else if (state.phase === 'drawn_decision') {
      if (state.drawnCardId) E.selectCardToPlay(state, state.drawnCardId, { skipHandoff: true });
      else E.passAfterDraw(state, true);
    } else if (state.phase === 'drawn_unplayable') {
      E.passAfterDraw(state, true);
    } else if (state.phase === 'choose_color') {
      E.chooseWildColor(state, BotAI.pickBestWildColor(state, player), { skipHandoff: true });
    } else if (state.phase === 'choose_action' && state.pendingPlay) {
      const step = state.pendingPlay.step;
      if (step === 'move_token' || step === 'wild_move_optional') {
        const tok = BotAI.chooseBotMoveToken(state, player.id, state.pendingPlay.steps);
        if (tok) E.executeTokenAction(state, tok.id, { skipHandoff: true });
        else E.skipWildMove(state, { skipHandoff: true });
      } else if (step === 'swap_select_own') {
        const pair = BotAI.chooseBotZeroSwap(state, player.id);
        E.executeTokenAction(state, pair.ownToken.id, { skipHandoff: true });
      } else if (step === 'swap_select_opponent') {
        const pair = BotAI.chooseBotZeroSwap(state, player.id);
        E.executeTokenAction(state, pair.oppToken.id, { skipHandoff: true });
      } else if (step === 'wild4_damage') {
        const target = BotAI.chooseBotWild4Target(state, player.id);
        E.executeTokenAction(state, target.id, { skipHandoff: true });
      }
    }
  }

  assert.equal(state.phase, 'gameover');
  assert.ok(state.winnerId === 0 || state.winnerId === 2);
});

test('Simple Mode deploys on own color or 0, does 1-hit capture, and keeps Reverse classic', () => {
  const state = E.createInitialState({
    rng: deterministicRng(),
    gameMode: 'simple',
    finishMode: C.FINISH_MODES.FORGIVING,
    skipHandoff: true,
    playerConfigs: [
      { name: 'Alice', occupied: true, isBot: false },
      { name: 'Bob', occupied: true, isBot: false },
      { name: 'Empty1', occupied: false, isBot: false },
      { name: 'Empty2', occupied: false, isBot: false },
    ],
  });

  // Tokens start with 1 life in Simple Mode
  assert.equal(state.players[0].tokens[0].shields, 1);

  // Playing own color (Red) immediately deploys 1 token from Base
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '3', num: 3, label: '3' }];
  const red4 = { id: 960, color: 'red', type: 'number', value: '4', num: 4, label: '4' };
  state.players[0].hand = [red4];

  assert.equal(state.players[0].tokens.filter((t) => t.status === 'active').length, 1);
  E.selectCardToPlay(state, red4.id, { skipHandoff: true });
  assert.equal(state.players[0].tokens.filter((t) => t.status === 'active').length, 2);

  // 1-hit capture knocks opponent back immediately and grants bonus turn (like Ludo)
  state.players[0].tokens[0].progress = 1;
  state.players[1].tokens[0].status = 'active';
  state.players[1].tokens[0].progress = (1 + 4 - 13 + 52) % 52; // global track 5 -> Blue progress 44
  const dummyHoldA = { id: 997, color: 'blue', type: 'number', value: '2', num: 2, label: '2' };
  state.players[0].hand.push(dummyHoldA);
  const simpleHit = E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });
  assert.equal(simpleHit.combat, true);
  assert.equal(simpleHit.bonusTurn, true);
  assert.equal(state.players[1].tokens[0].status, 'base');
  assert.equal(state.currentPlayerIndex, 0);
  assert.equal(state.phase, 'playing');

  // Non-combat move passes turn to opponent normally
  state.activeColor = 'red';
  const red2 = { id: 962, color: 'red', type: 'number', value: '2', num: 2, label: '2' };
  state.players[0].hand = [red2, dummyHoldA];
  E.selectCardToPlay(state, red2.id, { skipHandoff: true });
  const quietMove = E.executeTokenAction(state, state.players[0].tokens[0].id, { skipHandoff: true });
  assert.equal(Boolean(quietMove.combat), false);
  assert.equal(state.currentPlayerIndex, 1);

  // Reverse in 2-player Simple Mode acts as Skip without reversing movement
  state.currentPlayerIndex = 0;
  state.phase = 'playing';
  state.activeColor = 'red';
  const rev = { id: 961, color: 'red', type: 'reverse', value: 'reverse', num: null, label: 'Reverse' };
  const dummyHoldB = { id: 998, color: 'green', type: 'number', value: '9', num: 9, label: '9' };
  state.players[0].hand = [rev, dummyHoldB];
  E.selectCardToPlay(state, rev.id, { skipHandoff: true });
  assert.equal(state.reverseMoveTurnsLeft, 0);
  assert.equal(state.currentPlayerIndex, 0);
});

test('Simple Mode deploy log names the card, not the player twice', () => {
  const state = E.createInitialState({
    rng: deterministicRng(),
    gameMode: 'simple',
    skipHandoff: true,
    playerConfigs: [
      { name: 'Sora', occupied: true, isBot: false },
      { name: 'Pip', occupied: true, isBot: false },
      { name: 'Empty1', occupied: false, isBot: false },
      { name: 'Empty2', occupied: false, isBot: false },
    ],
  });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '3', num: 3, label: '3' }];
  const red4 = { id: 970, color: 'red', type: 'number', value: '4', num: 4, label: '4' };
  state.players[0].hand = [red4, { id: 971, color: 'blue', type: 'number', value: '2', num: 2, label: '2' }];

  const res = E.selectCardToPlay(state, red4.id, { skipHandoff: true });
  assert.equal(res.ok, true);
  const deployLog = state.logs.find((l) => l.text.includes('brought a piece out'));
  assert.ok(deployLog, 'expected a deploy log entry');
  assert.equal(deployLog.text, 'Sora played Red 4 and brought a piece out!');
});
