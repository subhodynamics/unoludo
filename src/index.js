import { GameRoom } from './room.js';

export { GameRoom };

function isAllowedOrigin(origin, env) {
  if (!origin) return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1')) {
    return true;
  }

  if (parsed.protocol === 'https:') {
    if (host === 'fourfold.subhadeep.in' || host.endsWith('.vercel.app')) {
      return true;
    }
  }

  const rawAllowed = typeof env?.ALLOWED_ORIGINS === 'string' ? env.ALLOWED_ORIGINS : '';
  if (rawAllowed) {
    const allowed = rawAllowed
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (allowed.includes(origin.toLowerCase())) {
      return true;
    }
  }

  return false;
}

function buildCorsHeaders(origin, env, allowPublicNoOrigin = false) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Upgrade, Connection',
    Vary: 'Origin',
  };
  if (origin) {
    if (isAllowedOrigin(origin, env)) {
      headers['Access-Control-Allow-Origin'] = origin;
    }
  } else if (allowPublicNoOrigin) {
    headers['Access-Control-Allow-Origin'] = '*';
  }
  return headers;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const isPublicEndpoint = url.pathname === '/' || url.pathname === '/health';
    const corsHeaders = buildCorsHeaders(origin, env, isPublicEndpoint);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method === 'GET' && url.pathname === '/') {
      return new Response(
        'fourfold-server running (/health, /ws). Open port 5173 for the frontend (http://localhost:5173/ or http://<your-lan-ip>:5173/ on Wi-Fi).',
        {
          status: 200,
          headers: {
            ...corsHeaders,
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }
      );
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      return new Response('ok', {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (url.pathname === '/ws') {
      if (request.method !== 'GET') {
        return new Response('Method Not Allowed', {
          status: 405,
          headers: corsHeaders,
        });
      }

      const upgradeHeader = request.headers.get('Upgrade') || '';
      if (upgradeHeader.toLowerCase() !== 'websocket') {
        return new Response('Expected Upgrade: websocket', {
          status: 426,
          headers: corsHeaders,
        });
      }

      if (!isAllowedOrigin(origin, env)) {
        return new Response('Forbidden origin', {
          status: 403,
          headers: corsHeaders,
        });
      }

      const rawRoom = url.searchParams.get('room') || '';
      const roomCode = rawRoom
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 12);

      if (!roomCode) {
        return new Response('Missing room query parameter', {
          status: 400,
          headers: corsHeaders,
        });
      }

      try {
        const id = env.GAME_ROOM.idFromName(roomCode);
        const stub = env.GAME_ROOM.get(id);
        return await stub.fetch(request);
      } catch (err) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'worker_do_fetch_error',
            roomCode,
            message: err instanceof Error ? err.message : String(err),
          })
        );
        return new Response('Internal server error', {
          status: 500,
          headers: corsHeaders,
        });
      }
    }

    return new Response('Not Found', {
      status: 404,
      headers: corsHeaders,
    });
  },
};
