/**
 * Authoritative Node.js HTTP + Socket.IO Server for Fourfold Multiplayer.
 * - Dev mode (`npm run dev`): listens on PORT 3001; Vite dev server proxies `/socket.io`.
 * - Production (`npm start`): serves built React app from `dist/` and Socket.IO on PORT 3000.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');
const { RoomManager } = require('./lib/room-manager.js');

const IS_PROD = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || (IS_PROD ? 3000 : 3001));
const DIST_DIR = path.join(__dirname, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function createAppServer() {
  const roomManager = new RoomManager();

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/health') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ ok: true, rooms: roomManager.rooms.size }));
      return;
    }

    if (!fs.existsSync(DIST_DIR)) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Fourfold API & Socket.IO server running. Run `npm run dev` or `npm run build && npm start`.');
      return;
    }

    let safeRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    let resolved = path.resolve(DIST_DIR, safeRel);
    if (!resolved.startsWith(DIST_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      // SPA fallback to dist/index.html
      resolved = path.join(DIST_DIR, 'index.html');
    }

    fs.readFile(resolved, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000',
      });
      res.end(data);
    });
  });

  const rawOrigins = (process.env.CORS_ORIGIN || '').trim();
  const corsOrigin =
    !rawOrigins || rawOrigins === '*'
      ? '*'
      : rawOrigins
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

  const io = new Server(server, {
    perMessageDeflate: false,
    httpCompression: false,
    cors: {
      origin: corsOrigin,
      methods: ['GET', 'POST'],
    },
  });

  io.on('connection', (socket) => {
    const clientWrapper = {
      id: socket.id,
      closed: false,
      sendJson(obj) {
        if (!this.closed) {
          socket.emit('msg', obj);
        }
      },
    };

    socket.on('msg', (msg) => {
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'create_room':
          roomManager.createRoom(clientWrapper, msg.playerName);
          break;
        case 'join_room':
          roomManager.joinRoom(clientWrapper, msg.roomCode, msg.playerName);
          break;
        case 'rejoin_room':
          roomManager.rejoinRoom(clientWrapper, msg.roomCode, msg.sessionToken);
          break;
        case 'leave_room':
          roomManager.leaveRoom(clientWrapper);
          break;
        case 'toggle_bot':
          roomManager.toggleSeatBot(clientWrapper, Number(msg.seatIndex));
          break;
        case 'fill_bots':
          roomManager.fillBots(clientWrapper);
          break;
        case 'switch_seat':
          roomManager.switchSeat(clientWrapper, Number(msg.seatIndex));
          break;
        case 'update_settings':
          roomManager.updateLobbySettings(clientWrapper, msg);
          break;
        case 'start_game':
          roomManager.startGame(clientWrapper, Boolean(msg.autoFillBots));
          break;
        case 'rematch':
          roomManager.rematch(clientWrapper);
          break;
        case 'send_chat':
          roomManager.sendChat(clientWrapper, msg.text);
          break;
        case 'send_ping':
          roomManager.sendPing(clientWrapper);
          break;
        case 'get_leaderboard':
          roomManager.sendLeaderboard(clientWrapper);
          break;
        default:
          roomManager.handleAction(clientWrapper, msg);
      }
    });

    socket.on('disconnect', () => {
      clientWrapper.closed = true;
      roomManager.detachSocket(clientWrapper);
    });
  });

  return { server, io, roomManager };
}

if (require.main === module) {
  const { server } = createAppServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Fourfold Socket.IO server running at http://0.0.0.0:${PORT}`);
  });
}

module.exports = { createAppServer };
