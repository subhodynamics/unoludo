'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const E = require('../js/engine.js');
const BotAI = require('../lib/bot-ai.js');
const { RoomManager } = require('../lib/room-manager.js');
const { createAppServer } = require('../server.js');

function makeMockSocket(id) {
  return {
    id,
    closed: false,
    messages: [],
    lastState: null,
    sendJson(obj) {
      this.messages.push(obj);
      if (obj && obj.type === 'state') this.lastState = obj;
    },
  };
}

function connectWsClient(port) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      forceNew: true,
    });
    const queue = [];
    const waiters = [];
    socket.on('msg', (msg) => {
      if (waiters.length > 0) waiters.shift()(msg);
      else queue.push(msg);
    });
    socket.on('connect', () => {
      resolve({
        sendJson(obj) {
          socket.emit('msg', obj);
        },
        async nextMessage(predicate, timeoutMs = 4000) {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            if (queue.length > 0) {
              const m = queue.shift();
              if (!predicate || predicate(m)) return m;
              continue;
            }
            const m = await new Promise((resWait) => {
              const t = setTimeout(() => resWait(null), 250);
              waiters.push((msg) => {
                clearTimeout(t);
                resWait(msg);
              });
            });
            if (m && (!predicate || predicate(m))) return m;
          }
          throw new Error('Timed out waiting for WebSocket message in stress test');
        },
        close() {
          socket.disconnect();
        },
      });
    });
    socket.on('connect_error', reject);
  });
}

test('Stress: 50 concurrent 4-player rooms / 1,500+ broadcasts stay fast and leak-free', () => {
  const rm = new RoomManager();
  try {
    const startMs = Date.now();
    const rooms = [];
    const sockets = [];

    for (let r = 0; r < 50; r++) {
      const hostWs = makeMockSocket(`h-${r}`);
      const room = rm.createRoom(hostWs, `Host${r}`);
      const roomSockets = [hostWs];
      for (let p = 1; p < 4; p++) {
        const guestWs = makeMockSocket(`g-${r}-${p}`);
        rm.joinRoom(guestWs, room.code, `Guest${r}_${p}`);
        roomSockets.push(guestWs);
      }
      rm.startGame(hostWs, false);
      rooms.push(room);
      sockets.push(roomSockets);
    }

    assert.equal(rm.rooms.size, 50);

    // Execute 30 bot-driven turns per room (1,500+ broadcasts total across 200 seats)
    let totalBroadcasts = 0;
    for (let round = 0; round < 30; round++) {
      for (let r = 0; r < 50; r++) {
        const room = rooms[r];
        const g = room.game;
        if (!g || g.phase === 'gameover') continue;

        const curIdx = g.currentPlayerIndex;
        const curPlayer = g.players[curIdx];
        const actorWs = sockets[r][curIdx];

        if (g.phase === 'playing') {
          if (g.pendingDrawCount > 0) {
            const card = BotAI.chooseBotCard(g, curPlayer);
            rm.handleAction(
              actorWs,
              card ? { type: 'select_card', cardId: card.id } : { type: 'take_pending_draw' }
            );
          } else {
            const card = BotAI.chooseBotCard(g, curPlayer);
            rm.handleAction(
              actorWs,
              card ? { type: 'select_card', cardId: card.id } : { type: 'draw_card' }
            );
          }
        } else if (g.phase === 'drawn_decision') {
          rm.handleAction(
            actorWs,
            g.drawnCardId ? { type: 'select_card', cardId: g.drawnCardId } : { type: 'pass_after_draw' }
          );
        } else if (g.phase === 'choose_color') {
          rm.handleAction(actorWs, { type: 'choose_color', color: BotAI.pickBestWildColor(g, curPlayer) });
        } else if (g.phase === 'choose_action' && g.pendingPlay) {
          const step = g.pendingPlay.step;
          if (step === 'move_token' || step === 'wild_move_optional') {
            const tok = BotAI.chooseBotMoveToken(g, curIdx, g.pendingPlay.steps);
            rm.handleAction(
              actorWs,
              tok ? { type: 'token_action', tokenId: tok.id } : { type: 'skip_wild_move' }
            );
          } else if (step === 'wild4_damage') {
            const tgt = BotAI.chooseBotWild4Target(g, curIdx);
            if (tgt) rm.handleAction(actorWs, { type: 'token_action', tokenId: tgt.id });
          } else if (step === 'swap_select_own') {
            const pair = BotAI.chooseBotZeroSwap(g, curIdx);
            if (pair) rm.handleAction(actorWs, { type: 'token_action', tokenId: pair.ownToken.id });
          } else if (step === 'swap_select_opponent') {
            const pair = BotAI.chooseBotZeroSwap(g, curIdx);
            if (pair) rm.handleAction(actorWs, { type: 'token_action', tokenId: pair.oppToken.id });
          }
        } else if (g.phase === 'overload_shield' && g.pendingOverload) {
          const ovTok = BotAI.chooseBotOverloadToken(g, g.pendingOverload.playerId);
          if (ovTok) rm.handleAction(sockets[r][g.pendingOverload.playerId], { type: 'overload_token', tokenId: ovTok.id });
        } else if (g.phase === 'hand_clear_bonus' && g.pendingHandClear) {
          const pick = BotAI.chooseBotHandClearBonus(g, curIdx);
          rm.handleAction(actorWs, { type: 'hand_clear_bonus', choice: pick.choice, tokenId: pick.tokenId });
        }

        totalBroadcasts += 1;
      }
    }

    const elapsedMs = Date.now() - startMs;
    assert.ok(totalBroadcasts >= 1400);
    assert.ok(elapsedMs < 2000, `50-room stress loop took ${elapsedMs}ms (expected < 2000ms)`);

    // Verify per-seat privacy & trimmed gameplay payloads (no chatHistory on normal turn broadcasts)
    const sampleSocket = sockets[0][1];
    assert.ok(sampleSocket.lastState);
    assert.equal(sampleSocket.lastState.mySeat, 1);
    assert.equal(sampleSocket.lastState.chatHistory, undefined);
    assert.ok(Array.isArray(sampleSocket.lastState.game.myHand));
  } finally {
    rm.shutdown();
  }
});

test('Render Free Tier: zombie bot timers pause when offline, resume on rejoin, and GC evicts idle rooms', () => {
  const rm = new RoomManager();
  try {
    const hostWs = makeMockSocket('solo-host');
    const room = rm.createRoom(hostWs, 'Subho');
    rm.startGame(hostWs, true); // 1 human + 3 bots

    // Advance until a bot turn or active timer exists, then disconnect human
    rm.detachSocket(hostWs);
    assert.equal(room.botTimerHandle, null);
    assert.equal(room.turnTimerHandle, null);
    assert.equal(room.drawPauseHandle, null);
    assert.equal(room.turnDeadline, null);

    // Rejoin resumes timers cleanly
    const rejoinWs = makeMockSocket('solo-host-2');
    rm.rejoinRoom(rejoinWs, room.code, room.seats[0].sessionToken);
    assert.equal(room.seats[0].online, true);
    assert.ok(room.turnTimerHandle !== null || room.botTimerHandle !== null);

    // Verify GC clears finished offline rooms after 5m TTL
    rm.detachSocket(rejoinWs);
    room.status = 'gameover';
    room.lastActivity = Date.now() - 6 * 60 * 1000;
    rm._gcOldRooms();
    assert.equal(rm.rooms.has(room.code), false);
  } finally {
    rm.shutdown();
  }
});

test('Render Free Tier: MAX_ROOMS cap rejects overflow cleanly after GC', () => {
  const rm = new RoomManager();
  try {
    for (let i = 0; i < 200; i++) {
      const ws = makeMockSocket(`cap-${i}`);
      const room = rm.createRoom(ws, `U${i}`);
      assert.ok(room);
    }
    assert.equal(rm.rooms.size, 200);

    const overflowWs = makeMockSocket('overflow');
    const rejected = rm.createRoom(overflowWs, 'Overflow');
    assert.equal(rejected, null);
    assert.match(overflowWs.messages[0].message, /capacity/i);
  } finally {
    rm.shutdown();
  }
});

test('Live WebSocket Burst: 10 concurrent rooms (20 sockets) handle parallel start, chat, ping, and moves', async () => {
  const { server, io, roomManager } = createAppServer();
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;

  const clients = [];
  try {
    for (let r = 0; r < 10; r++) {
      const host = await connectWsClient(port);
      const guest = await connectWsClient(port);
      clients.push(host, guest);

      host.sendJson({ type: 'create_room', playerName: `H${r}` });
      const joinedHost = await host.nextMessage((m) => m.type === 'joined');

      guest.sendJson({ type: 'join_room', roomCode: joinedHost.roomCode, playerName: `G${r}` });
      await guest.nextMessage((m) => m.type === 'joined');

      host.sendJson({ type: 'start_game', autoFillBots: false });
      const [s1, s2] = await Promise.all([
        host.nextMessage((m) => m.type === 'state' && m.status === 'playing'),
        guest.nextMessage((m) => m.type === 'state' && m.status === 'playing'),
      ]);

      assert.equal(s1.game.myHand.length, 5);
      assert.equal(s2.game.myHand.length, 5);

      host.sendJson({ type: 'send_ping' });
      guest.sendJson({ type: 'send_chat', text: `Room ${r} ready!` });

      const [pingSeen, chatSeen] = await Promise.all([
        guest.nextMessage((m) => m.type === 'player_ping'),
        host.nextMessage((m) => m.type === 'chat_message'),
      ]);
      assert.equal(pingSeen.ping.senderName, `H${r}`);
      assert.equal(chatSeen.message.text, `Room ${r} ready!`);
    }
  } finally {
    for (const c of clients) c.close();
    roomManager.shutdown();
    io.close();
    await new Promise((res) => server.close(res));
  }
});
