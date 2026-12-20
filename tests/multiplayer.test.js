'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { createAppServer } = require('../server.js');

function connectClient(port) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      forceNew: true,
    });

    const queue = [];
    const waiters = [];

    socket.on('msg', (msg) => {
      if (waiters.length > 0) {
        const w = waiters.shift();
        w(msg);
      } else {
        queue.push(msg);
      }
    });

    socket.on('connect', () => {
      resolve({
        sendJson(obj) {
          socket.emit('msg', obj);
        },
        async nextMessage(predicate) {
          const deadline = Date.now() + 3000;
          while (Date.now() < deadline) {
            if (queue.length > 0) {
              const m = queue.shift();
              if (!predicate || predicate(m)) return m;
              continue;
            }
            const m = await new Promise((resWait) => {
              const t = setTimeout(() => resWait(null), 300);
              waiters.push((msg) => {
                clearTimeout(t);
                resWait(msg);
              });
            });
            if (m && (!predicate || predicate(m))) return m;
          }
          throw new Error('Timed out waiting for Socket.IO message');
        },
        close() {
          socket.disconnect();
        },
      });
    });

    socket.on('connect_error', reject);
  });
}

test('Socket.IO room creation, private hands, out-of-turn rejection, and reconnection', async () => {
  const { server, io, roomManager } = createAppServer();
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;

  let c1, c2, c1Rejoin;
  try {
    c1 = await connectClient(port);
    c1.sendJson({ type: 'create_room', playerName: 'Alice' });
    const joined1 = await c1.nextMessage((m) => m.type === 'joined');
    assert.equal(joined1.roomCode.length, 4);
    assert.equal(joined1.seatIndex, 0);
    assert.ok(joined1.sessionToken);

    const lobby1 = await c1.nextMessage((m) => m.type === 'state');
    assert.equal(lobby1.status, 'lobby');
    assert.equal(lobby1.seats[0].name, 'Alice');

    c2 = await connectClient(port);
    c2.sendJson({ type: 'join_room', roomCode: joined1.roomCode, playerName: 'Bob' });
    const joined2 = await c2.nextMessage((m) => m.type === 'joined');
    assert.equal(joined2.seatIndex, 1);

    // Fill remaining 2 seats with bots and start game
    c1.sendJson({ type: 'start_game', autoFillBots: true });

    const game1 = await c1.nextMessage((m) => m.type === 'state' && m.status === 'playing');
    const game2 = await c2.nextMessage((m) => m.type === 'state' && m.status === 'playing');

    assert.equal(game1.mySeat, 0);
    assert.equal(game1.game.myHand.length, 5);
    assert.equal(game2.mySeat, 1);
    assert.equal(game2.game.myHand.length, 5);
    assert.notDeepEqual(
      game1.game.myHand.map((c) => c.id),
      game2.game.myHand.map((c) => c.id)
    );
    assert.equal(game1.game.players[1].hand, undefined);
    assert.equal(game1.game.players[1].cardCount, 5);
    assert.equal(game1.game.deck, undefined);

    // Out-of-turn validation
    c2.sendJson({ type: 'draw_card' });
    const errMsg = await c2.nextMessage((m) => m.type === 'error');
    assert.match(errMsg.message, /turn/i);

    // Reconnection with sessionToken
    c1.close();
    await new Promise((r) => setTimeout(r, 80));

    c1Rejoin = await connectClient(port);
    c1Rejoin.sendJson({
      type: 'rejoin_room',
      roomCode: joined1.roomCode,
      sessionToken: joined1.sessionToken,
    });
    const rejoined = await c1Rejoin.nextMessage((m) => m.type === 'joined');
    assert.equal(rejoined.seatIndex, 0);
    const rejoinState = await c1Rejoin.nextMessage((m) => m.type === 'state');
    assert.equal(rejoinState.mySeat, 0);
    assert.deepEqual(
      rejoinState.game.myHand.map((c) => c.id),
      game1.game.myHand.map((c) => c.id)
    );
  } finally {
    if (c1) c1.close();
    if (c2) c2.close();
    if (c1Rejoin) c1Rejoin.close();
    roomManager.shutdown();
    io.close();
    await new Promise((res) => server.close(res));
  }
});

test('2 human players can start a match without adding bots', async () => {
  const { server, io, roomManager } = createAppServer();
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;

  let c1, c2;
  try {
    c1 = await connectClient(port);
    c1.sendJson({ type: 'create_room', playerName: 'Alice' });
    const joined1 = await c1.nextMessage((m) => m.type === 'joined');

    // 1 player alone cannot start
    c1.sendJson({ type: 'start_game', autoFillBots: false });
    const err1 = await c1.nextMessage((m) => m.type === 'error');
    assert.match(err1.message, /at least 2/i);

    // 2nd player joins and switches to Yellow (opposite seat)
    c2 = await connectClient(port);
    c2.sendJson({ type: 'join_room', roomCode: joined1.roomCode, playerName: 'Bob' });
    await c2.nextMessage((m) => m.type === 'joined');
    c2.sendJson({ type: 'switch_seat', seatIndex: 2 });
    const joined2 = await c2.nextMessage((m) => m.type === 'joined');
    assert.equal(joined2.seatIndex, 2);

    // Start directly with just 2 players (no bots)
    c1.sendJson({ type: 'start_game', autoFillBots: false });
    const state1 = await c1.nextMessage((m) => m.type === 'state' && m.status === 'playing');
    assert.equal(state1.game.players[0].occupied, true);
    assert.equal(state1.game.players[1].occupied, false);
    assert.equal(state1.game.players[2].occupied, true);
    assert.equal(state1.game.players[3].occupied, false);

    // Room chat broadcasts to all players in the room and persists in room history
    c1.sendJson({ type: 'send_chat', text: 'Good luck!' });
    const chat1 = await c1.nextMessage((m) => m.type === 'chat_message');
    const chat2 = await c2.nextMessage((m) => m.type === 'chat_message');
    assert.equal(chat1.message.text, 'Good luck!');
    assert.equal(chat2.message.senderName, 'Alice');
    assert.equal(chat2.message.senderColor, 'red');

    // Room ping broadcasts to all players and enforces cooldown against rapid spam
    c2.sendJson({ type: 'send_ping' });
    const ping1 = await c1.nextMessage((m) => m.type === 'player_ping');
    const ping2 = await c2.nextMessage((m) => m.type === 'player_ping');
    assert.equal(ping1.ping.senderName, 'Bob');
    assert.equal(ping1.ping.senderColor, 'yellow');
    assert.equal(ping1.ping.targetName, 'Alice');
    assert.equal(ping2.ping.id, ping1.ping.id);

    c2.sendJson({ type: 'send_ping' });
    const spamErr = await c2.nextMessage((m) => m.type === 'error');
    assert.match(spamErr.message, /wait a moment/i);
  } finally {
    if (c1) c1.close();
    if (c2) c2.close();
    roomManager.shutdown();
    io.close();
    await new Promise((res) => server.close(res));
  }
});

test('server leaderboard tracks wins, catches, and responds to get_leaderboard', async () => {
  const { server, io, roomManager } = createAppServer();
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;

  let c1, c2;
  try {
    c1 = await connectClient(port);
    c1.sendJson({ type: 'create_room', playerName: 'Alice' });
    const joined1 = await c1.nextMessage((m) => m.type === 'joined');

    c2 = await connectClient(port);
    c2.sendJson({ type: 'join_room', roomCode: joined1.roomCode, playerName: 'Bob' });
    await c2.nextMessage((m) => m.type === 'joined');

    c1.sendJson({ type: 'start_game', autoFillBots: false });
    await c1.nextMessage((m) => m.type === 'state' && m.status === 'playing');

    const room = roomManager.rooms.get(joined1.roomCode);
    // Simulate Alice finishing her 4th token ongameover
    room.game.phase = 'gameover';
    room.game.winnerId = 0;
    for (const t of room.game.players[0].tokens) {
      t.status = 'finished';
      t.progress = 56;
    }
    roomManager._onStateChanged(room);

    const lbBroadcast = await c1.nextMessage((m) => m.type === 'leaderboard');
    assert.equal(lbBroadcast.entries.length, 2);
    assert.equal(lbBroadcast.entries[0].name, 'Alice');
    assert.equal(lbBroadcast.entries[0].wins, 1);
    assert.equal(lbBroadcast.entries[0].piecesHome, 4);
    assert.equal(lbBroadcast.entries[1].name, 'Bob');
    assert.equal(lbBroadcast.entries[1].wins, 0);

    // Direct get_leaderboard request works
    c2.sendJson({ type: 'get_leaderboard' });
    const lbResp = await c2.nextMessage((m) => m.type === 'leaderboard');
    assert.equal(lbResp.entries[0].name, 'Alice');
  } finally {
    if (c1) c1.close();
    if (c2) c2.close();
    roomManager.shutdown();
    io.close();
    await new Promise((res) => server.close(res));
  }
});
