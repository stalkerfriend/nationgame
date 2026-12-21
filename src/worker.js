// The front door: serves the pages, makes new games, and sends each request to the right game.
export { Game } from './game.js';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), b => LETTERS[b % LETTERS.length]).join('');

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    if (url.pathname === '/api/new' && req.method === 'POST') {
      const { name, gm } = await req.json().catch(() => ({}));
      for (let i = 0; i < 8; i++) {
        const code = newCode();
        const game = env.GAME.get(env.GAME.idFromName(code));
        const r = await game.fetch(new Request(`https://game/api/game/${code}/create`, {
          method: 'POST', body: JSON.stringify({ code, name, gm }), headers: { 'content-type': 'application/json' },
        }));
        if (r.status === 409) continue;            // code already used, try another
        if (!r.ok) return r;
        const { key } = await r.json();
        return Response.json({ code, key });
      }
      return Response.json({ error: 'Couldn’t make a game code. Try again.' }, { status: 500 });
    }

    const m = url.pathname.match(/^\/api\/game\/([A-Z0-9]{5})(\/img\/[a-z0-9]+)?$/i);
    if (m) {
      if (!m[2] && req.method !== 'POST') return Response.json({ error: 'Use POST.' }, { status: 405 });
      return env.GAME.get(env.GAME.idFromName(m[1].toUpperCase())).fetch(req);
    }
    if (url.pathname.startsWith('/api/')) return Response.json({ error: 'Not found' }, { status: 404 });

    return env.ASSETS.fetch(req);
  },
};
