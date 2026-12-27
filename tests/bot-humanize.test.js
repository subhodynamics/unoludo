'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/constants.js');
const E = require('../js/engine.js');
const BotAI = require('../lib/bot-ai.js');

test('assignBotIdentity picks unique non-colliding human names and valid archetypes', () => {
  const existing = ['Kai', 'Milo'];
  const picked = new Set();
  for (let i = 0; i < 6; i++) {
    const id = BotAI.assignBotIdentity([...existing, ...picked], `Bot ${i}`);
    assert.ok(id.name && !existing.includes(id.name));
    assert.ok(BotAI.BOT_ARCHETYPES[id.archetype]);
    picked.add(id.name);
  }
});

test('Tactician bot conserves Wild +4 when holding a valid non-wild move', () => {
  const state = E.createInitialState({ gameMode: 'simple', skipHandoff: true });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '3', num: 3, label: '3' }];
  state.players[0].hand = [
    { id: 1, color: 'red', type: 'number', value: '6', num: 6, label: '6' },
    { id: 2, color: 'wild', type: 'wild4', value: 'wild4', num: null, label: '+4' },
    { id: 3, color: 'blue', type: 'number', value: '2', num: 2, label: '2' },
    { id: 4, color: 'yellow', type: 'number', value: '5', num: 5, label: '5' },
  ];
  // Ensure opponents have plenty of cards (no emergency)
  state.players[1].hand = new Array(5).fill({ id: 99, color: 'blue', type: 'number', value: '1', num: 1, label: '1' });
  state.players[2].hand = new Array(5).fill({ id: 98, color: 'green', type: 'number', value: '1', num: 1, label: '1' });
  state.players[3].hand = new Array(5).fill({ id: 97, color: 'yellow', type: 'number', value: '1', num: 1, label: '1' });

  const pick = BotAI.chooseBotCard(state, state.players[0], { archetype: 'tactician', deterministic: true });
  assert.equal(pick.id, 1);
});

test('Bot avoids playing 0 swap when it would lose significant progress', () => {
  const state = E.createInitialState({ gameMode: 'hybrid', skipHandoff: true });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '4', num: 4, label: '4' }];

  // Bot has token far ahead (progress 45), opponent has token way behind (progress 2)
  state.players[0].tokens[0].progress = 45;
  state.players[1].tokens[0].progress = 2;

  state.players[0].hand = [
    { id: 1, color: 'red', type: 'number', value: '0', num: 0, label: '0' },
    { id: 2, color: 'red', type: 'number', value: '5', num: 5, label: '5' },
  ];

  const pick = BotAI.chooseBotCard(state, state.players[0], { archetype: 'steady', deterministic: true });
  assert.equal(pick.id, 2);
});

test('Threat-aware bot prefers safe star square over threatened exposed square', () => {
  const state = E.createInitialState({ gameMode: 'simple', skipHandoff: true });
  // Player 0 has two active tokens:
  // tokA at progress 5 -> +3 lands on 8 (Star safe square!)
  // tokB at progress 15 -> +3 lands on 18 (not safe), while Player 1 (start 13) has a token at progress 2 (track 15, 3 steps behind 18!)
  state.players[0].tokens[0].status = 'active';
  state.players[0].tokens[0].progress = 5;
  state.players[0].tokens[1].status = 'active';
  state.players[0].tokens[1].progress = 15;

  state.players[1].tokens[0].status = 'active';
  state.players[1].tokens[0].progress = 2; // global track 15, threatening global track 18

  // Even though tokB is further ahead, tokA lands on Star Safe 8 and tokB would step into danger
  const tok = BotAI.chooseBotMoveToken(state, 0, 3, { archetype: 'tactician', deterministic: true });
  assert.equal(tok.id, state.players[0].tokens[0].id);
});

test('Hand clear bonus prioritizes immediate Finish when advance reaches 56', () => {
  const state = E.createInitialState({ gameMode: 'hybrid', skipHandoff: true });
  state.players[0].tokens[0].status = 'active';
  state.players[0].tokens[0].progress = C.FINISH_PROGRESS - C.HAND_CLEAR_ADVANCE_STEPS; // 51 -> +5 = 56
  state.players[1].tokens[0].status = 'active';
  state.players[1].tokens[0].progress = 10;

  const bonus = BotAI.chooseBotHandClearBonus(state, 0, { archetype: 'tactician', deterministic: true });
  assert.equal(bonus.choice, 'advance');
  assert.equal(bonus.tokenId, state.players[0].tokens[0].id);
});
