// Public address of StreamHub (streamhub.treamz.me) → the adapters on the VPS.
// Lampa's paths go to the Lampa adapter, everything else to the Stremio adapter.
// The VPS addresses are Worker secrets (wrangler secret put STREMIO_URL / LAMPA_URL),
// not in the repo. Redirects (e.g. /play 302 to an m3u8) are passed through, not followed.
const LAMPA_PATHS = /^\/(plugin\.js|online_mod\.js|streams)(\/|$)/;

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const upstream = LAMPA_PATHS.test(u.pathname) ? env.LAMPA_URL : env.STREMIO_URL;
    if (!upstream) return new Response('upstream not configured', { status: 500 });
    const target = upstream.replace(/\/+$/, '') + u.pathname + u.search;
    const h = new Headers(req.headers);
    h.delete('host');
    h.set('X-Forwarded-Host', u.host);
    h.set('X-Forwarded-Proto', 'https');
    let r;
    try {
      r = await fetch(target, {
        method: req.method,
        headers: h,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : req.body,
        redirect: 'manual',
      });
    } catch (e) {
      return new Response('StreamHub unavailable: ' + e.message, { status: 502, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return new Response(r.body, { status: r.status, headers: r.headers });
  },
};
