// Cloudflare Worker: reicht Anfragen der Sport-App an Garmins offizielle Personal API weiter,
// weil eine Website nicht direkt auf Garmin zugreifen kann (CORS).
// Speichert nichts und loggt keine Inhalte. Nur lesende, unten erlaubte Pfade und Parameter.
const API = 'https://personal.connectapi.garmin.com';
const ORIGINS = ['https://xconner.github.io', 'http://localhost:8000', 'http://localhost:8765'];
const DATE = /^\d{4}-\d{2}-\d{2}$/, NUM = /^\d{1,4}$/;
const READ = {
  '/days': { path: '/usersummary-service/v2/dailysummaries', params: { startDate: DATE, endDate: DATE } },
  '/sleep': { path: '/sleep-service/sleep/dailySleepSummariesByDate', params: { startDate: DATE, endDate: DATE } },
  '/heart': { path: '/wellness-service/wellness/dailyHeartRate', params: { date: DATE } },
  '/activities': { path: '/activitylist-service/activities/search/activities', params: { start: NUM, limit: NUM, startDate: DATE, endDate: DATE } },
};

export default {
  async fetch(req) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization',
      'Access-Control-Max-Age': '86400', 'Vary': 'Origin', 'Cache-Control': 'no-store',
    };
    const say = (text, status) => new Response(text, { status, headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!ORIGINS.includes(origin)) return say('forbidden', 403);
    const url = new URL(req.url), auth = req.headers.get('Authorization') || '';

    const pass = async (target, init) => {
      let r;
      try { r = await fetch(target, { ...init, redirect: 'manual' }); } catch { return say('garmin unreachable', 502); }
      if (r.status >= 300 && r.status < 400) return say('unexpected redirect', 502);
      return new Response(r.status === 204 ? null : await r.text(), { status: r.status, headers: { ...cors, 'Content-Type': r.headers.get('Content-Type') || 'text/plain' } });
    };

    // Persönlicher Schlüssel -> Zugangstoken (24 h gültig, kommt als reiner Text)
    if (url.pathname === '/token' && req.method === 'POST') {
      if (!/^ApiKey \S+$/.test(auth)) return say('no key', 401);
      return pass(API + '/personalapitoken-service/personal-api/personal-api-key/token', { method: 'POST', headers: { Authorization: auth } });
    }
    const route = Object.hasOwn(READ, url.pathname) ? READ[url.pathname] : null;
    if (!route || req.method !== 'GET') return say('not found', 404);
    if (!/^Bearer \S+$/.test(auth)) return say('no token', 401);
    const q = new URLSearchParams();
    for (const [k, v] of url.searchParams) {
      if (!Object.hasOwn(route.params, k) || !route.params[k].test(v)) return say('bad parameter', 400);
      q.set(k, v);
    }
    return pass(`${API}${route.path}?${q}`, { headers: { Authorization: auth, Accept: 'application/json' } });
  },
};
