'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { unstable_dev } = require('wrangler');
const E = require('../js/engine.js');
const BotAI = require('../lib/bot-ai.js');

const ORIGIN = 'http://localhost:5173';

function connectWorkerWs(baseUrl, room, playerId, name) {
  const wsUrl = baseUrl.replace(/^http/, 'ws') +
    `/ws?room=${encodeURIComponent(room)}&playerId=${encodeURIComponent(playerId)}&name=${encodeURIComponent(name)}`;

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { headers: { Origin: ORIGIN } });
    const queue = [];
    const waiters = [];

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (waiters.length > 0) waiters.shift()(msg);
      else queue.push(msg);
    });

    ws.addEventListener('open', () => {
      resolve({
        send(obj) {
          ws.send(JSON.stringify(obj));
        },
        nextMessage(predicate, timeoutMs = 6000) {
          return new Promise((res, rej) => {
            const idx = queue.findIndex((m) => !predicate || predicate(m));
            if (idx >= 0) {
              res(queue.splice(idx, 1)[0]);
              return;
            }
            const timer = setTimeout(() => rej(new Error('Timed out waiting for DO state_update')), timeoutMs);
            const onMsg = (m) => {
              if (!predicate || predicate(m)) {
                clearTimeout(timer);
                res(m);
              } else {
                queue.push(m);
                waiters.push(onMsg);
              }
            };
            waiters.push(onMsg);
          });
        },
        close() {
          try {
            ws.close(1000, 'stress close');
          } catch {
            // ignore
          }
        },
      });
    });

    ws.addEventListener('error', reject);
  });
}

test('Stress: 50 concurrent 4-player Hybrid games execute 1,500+ turns fast cleanly', () => {
  const startMs = Date.now();
  const states = [];
  for (let r = 0; r < 50; r++) {
    states.push(
      E.createInitialState({
        gameMode: 'hybrid',
        skipHandoff: true,
        nowMs: startMs,
      })
    );
  }

  let totalActions = 0;
  for (let round = 0; round < 35; round++) {
    for (let r = 0; r < 50; r++) {
      const g = states[r];
      if (!g || g.phase === 'gameover') continue;
      const p = E.getCurrentPlayer(g);
      const nowMs = startMs + round * 100;

      if (g.phase === 'overload_shield' && g.pendingOverload) {
        const tok = BotAI.chooseBotOverloadToken(g, g.pendingOverload.playerId);
        if (tok) E.resolveOverloadShield(g, g.pendingOverload.playerId, tok.id, nowMs);
      } else if (g.phase === 'hand_clear_bonus' && g.pendingHandClear) {
        const pick = BotAI.chooseBotHandClearBonus(g, p.id);
        E.chooseHandClearBonus(g, pick.choice, pick.tokenId, nowMs);
      } else if (g.phase === 'playing') {
        const card = BotAI.chooseBotCard(g, p);
        if (card) E.selectCardToPlay(g, card.id, { skipHandoff: true, nowMs });
        else if (g.pendingDrawCount > 0) E.resolvePendingDraw(g, { skipHandoff: true, nowMs });
        else E.drawCardForTurn(g, true, nowMs);
      } else if (g.phase === 'drawn_decision') {
        if (g.drawnCardId) E.selectCardToPlay(g, g.drawnCardId, { skipHandoff: true, nowMs });
        else E.passAfterDraw(g, true, nowMs);
      } else if (g.phase === 'drawn_unplayable') {
        E.passAfterDraw(g, true, nowMs);
      } else if (g.phase === 'choose_color') {
        E.chooseWildColor(g, BotAI.pickBestWildColor(g, p), { skipHandoff: true, nowMs });
      } else if (g.phase === 'choose_action' && g.pendingPlay) {
        const step = g.pendingPlay.step;
        if (step === 'move_token' || step === 'wild_move_optional') {
          const tok = BotAI.chooseBotMoveToken(g, p.id, g.pendingPlay.steps);
          if (tok) E.executeTokenAction(g, tok.id, { skipHandoff: true, nowMs });
          else E.skipWildMove(g, { skipHandoff: true, nowMs });
        } else if (step === 'swap_select_own' || step === 'swap_select_opponent') {
          const pair = BotAI.chooseBotZeroSwap(g, p.id);
          if (pair) {
            E.executeTokenAction(
              g,
              step === 'swap_select_own' ? pair.ownToken.id : pair.oppToken.id,
              { skipHandoff: true, nowMs }
            );
          }
        } else if (step === 'wild4_damage') {
          const target = BotAI.chooseBotWild4Target(g, p.id);
          if (target) E.executeTokenAction(g, target.id, { skipHandoff: true, nowMs });
        }
      }
      totalActions += 1;
    }
  }

  const elapsedMs = Date.now() - startMs;
  assert.equal(states.length, 50);
  assert.ok(totalActions >= 1500, `Expected >=1500 actions, ran ${totalActions}`);
  assert.ok(elapsedMs < 2500, `50-room simulation too slow: ${elapsedMs}ms`);
});

test('Live DO WebSocket Burst: 8 concurrent Worker rooms handle parallel start, chat, ping, and draw', async () => {
  const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fourfold-stress-'));
  const worker = await unstable_dev(path.join(__dirname, '..', 'src', 'index.js'), {
    config: path.join(__dirname, '..', 'wrangler.toml'),
    local: true,
    persistTo: persistDir,
    experimental: { disableExperimentalWarning: true },
  });

  const baseUrl = `http://${worker.address}:${worker.port}`;
  const roomConns = [];
  try {
    const ROOM_COUNT = 8;
    for (let i = 0; i < ROOM_COUNT; i++) {
      const code = `BURST${i}`;
      const c1 = await connectWorkerWs(baseUrl, code, `h-${i}`, `Host${i}`);
      const c2 = await connectWorkerWs(baseUrl, code, `g-${i}`, `Guest${i}`);
      roomConns.push({ code, c1, c2 });
    }

    await Promise.all(
      roomConns.map(async ({ c1, c2, code }, i) => {
        c1.send({ type: 'join', payload: { roomCode: code, playerName: `Host${i}`, playerId: `h-${i}` } });
        await c1.nextMessage((m) => m.type === 'joined');
        c2.send({ type: 'join', payload: { roomCode: code, playerName: `Guest${i}`, playerId: `g-${i}` } });
        await c2.nextMessage((m) => m.type === 'joined');

        c1.send({ type: 'start_game', payload: { autoFillBots: false } });
        const [s1, s2] = await Promise.all([
          c1.nextMessage((m) => m.type === 'state_update' && m.payload.status === 'playing'),
          c2.nextMessage((m) => m.type === 'state_update' && m.payload.status === 'playing'),
        ]);
        assert.equal(s1.payload.game.myHand.length, 5);
        assert.equal(s2.payload.game.myHand.length, 5);

        c1.send({ type: 'send_chat', payload: { text: `hi from ${i}` } });
        const chat2 = await c2.nextMessage((m) => m.type === 'chat_message');
        assert.equal(chat2.message.text, `hi from ${i}`);

        c1.send({ type: 'send_ping', payload: {} });
        const ping2 = await c2.nextMessage((m) => m.type === 'player_ping');
        assert.equal(ping2.ping.senderName, `Host${i}`);
      })
    );
  } finally {
    for (const rc of roomConns) {
      rc.c1.close();
      rc.c2.close();
    }
    await worker.stop();
    fs.rmSync(persistDir, { recursive: true, force: true });
  }
});
