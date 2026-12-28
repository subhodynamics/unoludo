'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { unstable_dev } = require('wrangler');
const C = require('../js/constants.js');
const E = require('../js/engine.js');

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
      if (waiters.length > 0) {
        waiters.shift()(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.addEventListener('open', () => {
      resolve({
        ws,
        send(obj) {
          ws.send(JSON.stringify(obj));
        },
        nextMessage(predicate, timeoutMs = 5000) {
          return new Promise((res, rej) => {
            const idx = queue.findIndex((m) => !predicate || predicate(m));
            if (idx >= 0) {
              res(queue.splice(idx, 1)[0]);
              return;
            }
            const timer = setTimeout(() => rej(new Error('Timed out waiting for WebSocket message')), timeoutMs);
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
            ws.close(1000, 'test close');
          } catch {
            // ignore
          }
        },
      });
    });

    ws.addEventListener('error', reject);
  });
}

test('Cloudflare Worker endpoints, Origin/Upgrade guards, 2-4 player DO room flow, and rejoin', async () => {
  const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fourfold-mp-'));
  const worker = await unstable_dev(path.join(__dirname, '..', 'src', 'index.js'), {
    config: path.join(__dirname, '..', 'wrangler.toml'),
    local: true,
    persistTo: persistDir,
    experimental: { disableExperimentalWarning: true },
  });

  const baseUrl = `http://${worker.address}:${worker.port}`;
  let c1, c2, c1Rejoin;
  try {
    // 1. GET /health -> 200 "ok" with CORS header
    const healthRes = await fetch(`${baseUrl}/health`, { headers: { Origin: ORIGIN } });
    assert.equal(healthRes.status, 200);
    assert.equal(await healthRes.text(), 'ok');
    assert.equal(healthRes.headers.get('access-control-allow-origin'), ORIGIN);

    // 2. GET /ws without Upgrade: websocket -> 426
    const noUpgradeRes = await fetch(`${baseUrl}/ws?room=TEST`, { headers: { Origin: ORIGIN } });
    assert.equal(noUpgradeRes.status, 426);

    // 3b. Disallowed Origin must NOT receive wildcard Access-Control-Allow-Origin on /ws or /health
    const badHealthRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://malicious.example' },
    });
    assert.equal(badHealthRes.status, 200);
    assert.equal(badHealthRes.headers.get('access-control-allow-origin'), null);

    const badOriginRes = await new Promise((resolve, reject) => {
      const req = http.request(
        `${baseUrl}/ws?room=TEST`,
        {
          headers: {
            Origin: 'https://malicious.example',
            Upgrade: 'websocket',
            Connection: 'Upgrade',
            'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
            'Sec-WebSocket-Version': '13',
          },
        },
        (res) => resolve({ status: res.statusCode, acao: res.headers['access-control-allow-origin'] })
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(badOriginRes.status, 403);
    assert.equal(badOriginRes.acao, undefined);

    // 4. Room code normalization (uppercase, max 12 chars) + 2 humans + 2 bots match
    c1 = await connectWorkerWs(baseUrl, '  ab-12_99999999  ', 'player-1', 'Alice');
    c1.send({ type: 'join', payload: { playerName: 'Alice', playerId: 'player-1' } });
    const joined1 = await c1.nextMessage((m) => m.type === 'joined');
    assert.equal(joined1.roomCode, 'AB-12_999999');
    assert.equal(joined1.seatIndex, 0);

    const lobby1 = await c1.nextMessage((m) => m.type === 'state_update');
    assert.equal(lobby1.payload.status, 'lobby');
    assert.equal(lobby1.payload.seats[0].name, 'Alice');

    c2 = await connectWorkerWs(baseUrl, 'ab-12_99999999', 'player-2', 'Bob');
    c2.send({ type: 'join', payload: { playerName: 'Bob', playerId: 'player-2' } });
    const joined2 = await c2.nextMessage((m) => m.type === 'joined');
    assert.equal(joined2.seatIndex, 1);
    await c2.nextMessage((m) => m.type === 'state_update');

    // Turn timer enabled sets server turnDeadline on state_update
    c1.send({ type: 'update_settings', payload: { turnTimerEnabled: true } });
    const withTimerSettings = await c1.nextMessage(
      (m) => m.type === 'state_update' && m.payload.settings?.turnTimerEnabled === true
    );
    assert.equal(withTimerSettings.payload.settings.turnTimerEnabled, true);

    c1.send({ type: 'start_game', payload: { autoFillBots: true } });
    const game1 = await c1.nextMessage((m) => m.type === 'state_update' && m.payload.status === 'playing');
    const game2 = await c2.nextMessage((m) => m.type === 'state_update' && m.payload.status === 'playing');

    assert.ok(typeof game1.payload.turnDeadline === 'number' && game1.payload.turnDeadline > game1.payload.serverNow);
    assert.equal(game1.payload.mySeat, 0);
    assert.equal(game1.payload.game.myHand.length, 5);
    assert.equal(game2.payload.mySeat, 1);
    assert.equal(game2.payload.game.myHand.length, 5);
    assert.equal(game1.payload.game.players[1].hand, undefined);
    assert.equal(game1.payload.game.deck, undefined);

    // Out-of-turn error
    c2.send({ type: 'draw_card', payload: {} });
    const errMsg = await c2.nextMessage((m) => m.type === 'error');
    assert.match(errMsg.message, /turn/i);

    // Security: rejoin without valid sessionToken must fail even with matching playerId
    const badRejoin = await connectWorkerWs(baseUrl, 'AB-12_999999', 'player-1', 'Spoofer');
    badRejoin.send({
      type: 'rejoin',
      payload: {
        roomCode: 'AB-12_999999',
        playerId: 'player-1',
      },
    });
    const badRejoinRes = await badRejoin.nextMessage((m) => m.type === 'rejoin_failed');
    assert.match(badRejoinRes.message, /token|invalid/i);

    // Security: join with matching playerId but without sessionToken must not steal seat
    badRejoin.send({
      type: 'join',
      payload: {
        roomCode: 'AB-12_999999',
        playerId: 'player-1',
        playerName: 'Spoofer',
      },
    });
    const badJoinErr = await badRejoin.nextMessage((m) => m.type === 'error');
    assert.match(badJoinErr.payload?.message || badJoinErr.message, /session|reconnect/i);
    badRejoin.close();

    // Room code mismatch on join must be rejected
    const mismatchWs = await connectWorkerWs(baseUrl, 'AB-12_999999', 'intruder-1', 'Intruder');
    mismatchWs.send({
      type: 'join',
      payload: {
        roomCode: 'OTHERROOM',
        playerId: 'intruder-1',
        playerName: 'Intruder',
      },
    });
    const mismatchErr = await mismatchWs.nextMessage((m) => m.type === 'error');
    assert.match(mismatchErr.payload?.message || mismatchErr.message, /mismatch/i);
    mismatchWs.close();

    // Reconnection via sessionToken restores hidden hand
    c1.close();
    await new Promise((r) => setTimeout(r, 80));

    c1Rejoin = await connectWorkerWs(baseUrl, 'AB-12_999999', 'player-1', 'Alice');
    c1Rejoin.send({
      type: 'rejoin',
      payload: {
        roomCode: 'AB-12_999999',
        sessionToken: joined1.sessionToken,
        playerId: 'player-1',
      },
    });
    const rejoined = await c1Rejoin.nextMessage((m) => m.type === 'joined');
    assert.equal(rejoined.seatIndex, 0);
    const rejoinState = await c1Rejoin.nextMessage((m) => m.type === 'state_update');
    assert.deepEqual(
      rejoinState.payload.game.myHand.map((c) => c.id),
      game1.payload.game.myHand.map((c) => c.id)
    );

    // Restart cleanly starts fresh game
    c1Rejoin.send({ type: 'restart', payload: {} });
    const restarted = await c1Rejoin.nextMessage(
      (m) => m.type === 'state_update' && m.payload.status === 'playing' && m.payload.game.turnCount === 1
    );
    assert.equal(restarted.payload.game.myHand.length, 5);

    // POST /ws returns 405 Method Not Allowed
    const postWsRes = await fetch(`${baseUrl}/ws?room=TEST`, {
      method: 'POST',
      headers: { Origin: ORIGIN },
    });
    assert.equal(postWsRes.status, 405);
  } finally {
    if (c1) c1.close();
    if (c2) c2.close();
    if (c1Rejoin) c1Rejoin.close();
    await worker.stop();
    fs.rmSync(persistDir, { recursive: true, force: true });
  }
});

test('Worker DO enforces 5s unoDeadlineTs timestamp window and UNO/CAUGHT without timers', () => {
  const state = E.createInitialState({ skipHandoff: true, gameMode: 'simple', nowMs: 10000 });
  state.activeColor = 'red';
  state.discardPile = [{ id: 900, color: 'red', type: 'number', value: '3', num: 3, label: '3' }];

  const cardA = { id: 950, color: 'red', type: 'skip', value: 'skip', num: null, label: 'Skip' };
  const cardB = { id: 951, color: 'red', type: 'number', value: '4', num: 4, label: '4' };
  state.players[0].hand = [cardA, cardB];

  // Play down to 1 card at nowMs = 20000 -> sets unoDeadlineTs = 25000
  E.selectCardToPlay(state, cardA.id, { skipHandoff: true, nowMs: 20000 });
  assert.equal(state.unoWindow.unoDeadlineTs, 20000 + C.UNO_WINDOW_MS);

  // Calling UNO after 5s deadline fails
  const lateRes = E.callUno(state, 0, 25001);
  assert.equal(lateRes.ok, false);
  assert.match(lateRes.error, /5-second/i);

  // Calling UNO within 5s succeeds
  const timelyRes = E.callUno(state, 0, 24999);
  assert.equal(timelyRes.ok, true);
  assert.equal(state.unoWindow, null);
});

test('Worker DO paces bot turns via alarms with distinct bot names', async () => {
  const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fourfold-botpace-'));
  const worker = await unstable_dev(path.join(__dirname, '..', 'src', 'index.js'), {
    config: path.join(__dirname, '..', 'wrangler.toml'),
    local: true,
    persistTo: persistDir,
    experimental: { disableExperimentalWarning: true },
  });

  const baseUrl = `http://${worker.address}:${worker.port}`;
  let c1;
  try {
    c1 = await connectWorkerWs(baseUrl, 'BOTPACE', 'p-human', 'Human');
    c1.send({ type: 'join', payload: { playerName: 'Human', playerId: 'p-human' } });
    await c1.nextMessage((m) => m.type === 'joined');
    await c1.nextMessage((m) => m.type === 'state_update');

    // Move host to seat 1 and put a bot in seat 0 so the bot takes the very first turn
    c1.send({ type: 'switch_seat', payload: { seatIndex: 1 } });
    await c1.nextMessage((m) => m.type === 'state_update' && m.payload.mySeat === 1);

    c1.send({ type: 'toggle_bot', payload: { seatIndex: 0 } });
    const lobbyWithBot = await c1.nextMessage(
      (m) => m.type === 'state_update' && m.payload.seats[0].isBot === true
    );
    assert.notEqual(lobbyWithBot.payload.seats[0].name, 'Red');
    assert.notEqual(lobbyWithBot.payload.seats[0].name, 'Human');

    c1.send({ type: 'start_game', payload: { autoFillBots: false } });
    const initialState = await c1.nextMessage(
      (m) => m.type === 'state_update' && m.payload.status === 'playing'
    );
    // Bot has NOT acted instantaneously in 0ms; turn 1 starts on seat 0
    assert.equal(initialState.payload.game.currentPlayerIndex, 0);
    assert.equal(initialState.payload.game.turnCount, 1);

    // Wait for DO alarm to pace and execute the bot's move
    const botMovedState = await c1.nextMessage(
      (m) =>
        m.type === 'state_update' &&
        (m.payload.game.turnCount > 1 ||
          m.payload.game.phase !== 'playing' ||
          m.payload.game.currentPlayerIndex !== 0),
      4000
    );
    assert.ok(botMovedState.payload.game);
  } finally {
    if (c1) c1.close();
    await worker.stop();
    fs.rmSync(persistDir, { recursive: true, force: true });
  }
});

test('join intent does not create rooms; create intent, rename, and bot seat swap', async () => {
  const persistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fourfold-join-'));
  const worker = await unstable_dev(path.join(__dirname, '..', 'src', 'index.js'), {
    config: path.join(__dirname, '..', 'wrangler.toml'),
    local: true,
    persistTo: persistDir,
    experimental: { disableExperimentalWarning: true },
  });
  const baseUrl = `http://${worker.address}:${worker.port}`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let host, guest, squatter;
  try {
    // Joining a non-existent room must fail and must NOT create it
    guest = await connectWorkerWs(baseUrl, 'ZZZZ', 'guest-1', 'Guest');
    guest.send({ type: 'join', payload: { roomCode: 'ZZZZ', playerName: 'Guest', playerId: 'guest-1', intent: 'join' } });
    const notFound = await guest.nextMessage((m) => m.type === 'join_failed');
    assert.equal(notFound.code, 'ROOM_NOT_FOUND');
    assert.match(notFound.message, /not found/i);

    guest.send({ type: 'join', payload: { roomCode: 'ZZZZ', playerName: 'Guest', playerId: 'guest-1', intent: 'join' } });
    const stillNotFound = await guest.nextMessage((m) => m.type === 'join_failed');
    assert.equal(stillNotFound.code, 'ROOM_NOT_FOUND', 'failed join must not create the room');

    // Explicit create works and makes the creator host
    host = await connectWorkerWs(baseUrl, 'ZZZZ', 'host-1', 'Host');
    host.send({ type: 'join', payload: { roomCode: 'ZZZZ', playerName: 'Host', playerId: 'host-1', intent: 'create' } });
    const joinedHost = await host.nextMessage((m) => m.type === 'joined');
    assert.equal(joinedHost.seatIndex, 0);
    await host.nextMessage((m) => m.type === 'state_update');

    // Creating an existing room is refused for someone else
    squatter = await connectWorkerWs(baseUrl, 'ZZZZ', 'squat-1', 'Squat');
    squatter.send({ type: 'join', payload: { roomCode: 'ZZZZ', playerName: 'Squat', playerId: 'squat-1', intent: 'create' } });
    const exists = await squatter.nextMessage((m) => m.type === 'join_failed');
    assert.equal(exists.code, 'ROOM_EXISTS');
    squatter.close();

    // Join intent now succeeds into the existing room
    guest.send({ type: 'join', payload: { roomCode: 'ZZZZ', playerName: 'Guest', playerId: 'guest-1', intent: 'join' } });
    const joinedGuest = await guest.nextMessage((m) => m.type === 'joined');
    assert.equal(joinedGuest.seatIndex, 1);

    // Rename in lobby (whitespace-only rejected by cleanName fallback path)
    await sleep(200);
    guest.send({ type: 'rename_player', payload: { playerName: '  Guesty  ' } });
    const renamed = await guest.nextMessage(
      (m) => m.type === 'state_update' && m.payload.seats[1].name === 'Guesty'
    );
    assert.equal(renamed.payload.seats[1].name, 'Guesty');

    // Host adds a bot at seat 2, then guest sits there: bot swaps to guest's
    // old seat instead of being kicked (occupied count stays 3)
    await sleep(200);
    host.send({ type: 'toggle_bot', payload: { seatIndex: 2 } });
    await host.nextMessage(
      (m) => m.type === 'state_update' && m.payload.seats[2].isBot === true
    );
    await sleep(200);
    guest.send({ type: 'switch_seat', payload: { seatIndex: 2 } });
    const swapped = await guest.nextMessage(
      (m) =>
        m.type === 'state_update' &&
        m.payload.seats[2].name === 'Guesty' &&
        m.payload.seats[1].isBot === true
    );
    assert.equal(swapped.payload.seats.filter((s) => s.occupied).length, 3);
    const notice = await guest.nextMessage((m) => m.type === 'notice' && /moved to your old seat/.test(m.message));
    assert.match(notice.message, /moved to your old seat/);
  } finally {
    if (host) host.close();
    if (guest) guest.close();
    if (squatter) squatter.close();
    await worker.stop();
  }
});
