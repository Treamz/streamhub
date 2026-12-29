import Fastify from 'fastify';
import { timingSafeEqual as keyEqual } from 'node:crypto';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { resolveServer, serverList, SITE_HEADERS, type CinejoyStream } from './lumen.js';

/**
 * Cinejoy (cinejoy.pk): films and series in English by TMDB id, from four servers of its own
 * API (lumen.ts): Light (up to 4K), Nebula, Solara and Polaris.
 *
 * Light's CDN (lightspeed.st) answers 404 "Removed" to everything without Cinejoy's Origin,
 * segments included, and both lightspeed.st and Nebula's bright67.online are cut by SNI on
 * some home networks. So the servers in CINEJOY_PROXY (default Light and Nebula) go through
 * /hls: playlists are rewritten, segments and subtitles passed through. Solara and Polaris open
 * from any IP without headers and are handed out as they are.
 */

const PORT = Number(process.env.PORT ?? 5300);
const PUBLIC_URL = (process.env.CINEJOY_PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, '');
const SECRET = process.env.CINEJOY_SECRET || randomBytes(24).toString('hex');
const TMDB_KEY = (process.env.TMDB_API_KEY ?? '').trim();
const SERVERS = (process.env.CINEJOY_SERVERS ?? 'Light,Nebula,Solara,Polaris').split(',').map((s) => s.trim()).filter(Boolean);
const PROXIED = new Set(
  (process.env.CINEJOY_PROXY ?? 'Light,Nebula').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
);
const TIMEOUT_MS = Number(process.env.CINEJOY_TIMEOUT_MS ?? 5000);

interface QueryRequest {
  imdb?: string;
  type?: 'movie' | 'series' | 'any';
  season?: number;
  episode?: number;
}

interface Stream {
  id: string;
  title: string;
  url: string;
  quality?: string;
  source: string;
  subtitles?: Array<{ url: string; lang: string; label?: string }>;
  behaviorHints?: Record<string, unknown>;
}

/* ---------- signed proxy ---------- */

const sign = (url: string) => createHmac('sha256', SECRET).update(url).digest('base64url').slice(0, 22);

function signedOk(url: string, sig: string): boolean {
  const want = Buffer.from(sign(url));
  const got = Buffer.from(String(sig ?? ''));
  return want.length === got.length && timingSafeEqual(want, got);
}

const proxied = (url: string) => `${PUBLIC_URL}/hls?u=${encodeURIComponent(url)}&s=${sign(url)}`;

function rewritePlaylist(text: string, base: string): string {
  const wrap = (ref: string) => {
    try {
      return proxied(new URL(ref, base).toString());
    } catch {
      return ref;
    }
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_m, ref) => `URI="${wrap(ref)}"`);
      return wrap(t);
    })
    .join('\n');
}

/* ---------- streams ---------- */

function qualityOf(resolution?: string): string | undefined {
  const m = resolution?.match(/^(\d+)x(\d+)$/);
  if (!m) return undefined;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (w >= 3200 || h >= 1800) return '2160p';
  if (w >= 1800 || h >= 1000) return '1080p';
  if (w >= 1200 || h >= 700) return '720p';
  if (w >= 800 || h >= 450) return '480p';
  return `${h}p`;
}

interface Checked {
  server: string;
  stream: CinejoyStream;
  resolution?: string;
  hevc: boolean;
  audio: string[];
}

/** The master playlist is read once: it proves the link is alive and gives the best resolution. */
async function check(server: string, stream: CinejoyStream): Promise<Checked | null> {
  const res = await fetch(stream.playlist, { headers: SITE_HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = res.ok ? await res.text() : '';
  if (!text.startsWith('#EXTM3U')) return null;
  let best: [number, number] | null = null;
  let hevc = false;
  for (const line of text.split('\n')) {
    const r = line.match(/RESOLUTION=(\d+)x(\d+)/);
    if (!r) continue;
    const v: [number, number] = [Number(r[1]), Number(r[2])];
    if (!best || v[0] * v[1] > best[0] * best[1]) {
      best = v;
      hevc = /CODECS="[^"]*\b(hvc1|hev1)/.test(line);
    }
  }
  const audio = [...text.matchAll(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*?NAME="([^"]+)"/g)].map((a) => a[1]);
  // Commentary tracks have whole sentences for names; they are left out of the title.
  const names = [...new Set(audio)].filter((a) => !/commentary/i.test(a)).map((a) => (a.length > 24 ? a.slice(0, 23) + '…' : a));
  return { server, stream, resolution: best ? `${best[0]}x${best[1]}` : undefined, hevc, audio: names.slice(0, 4) };
}

function toStream(c: Checked, series: boolean): Stream {
  const viaProxy = PROXIED.has(c.server.toLowerCase());
  const subs = c.stream.captions
    .filter((s) => s.language && s.language !== 'und')
    .map((s) => ({ url: viaProxy ? proxied(s.url) : s.url, lang: s.language!, label: s.language }));
  return {
    id: `cinejoy-${c.server.toLowerCase()}`,
    title: [c.server, c.resolution, c.hevc ? 'HEVC' : '', c.audio.length ? '🔊 ' + c.audio.join(', ') : ''].filter(Boolean).join(' · '),
    url: viaProxy ? proxied(c.stream.playlist) : c.stream.playlist,
    quality: qualityOf(c.resolution),
    source: 'Cinejoy',
    ...(subs.length ? { subtitles: subs } : {}),
    ...(series ? { behaviorHints: { bingeGroup: `cinejoy-${c.server.toLowerCase()}` } } : {}),
  };
}

/* ---------- IMDb -> TMDB ---------- */

const tmdbCache = new Map<string, { id: number | null; at: number }>();

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T | null> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${new URL(url).host} status ${res.status}`);
  return (await res.json()) as T;
}

async function tmdbIdFor(imdb: string, kind: 'movie' | 'series'): Promise<number | null> {
  const key = kind + ':' + imdb;
  const hit = tmdbCache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.id;

  let id: number | null = null;
  if (TMDB_KEY) {
    const v4 = TMDB_KEY.length > 40; // v4 read token vs v3 key
    const url = `https://api.themoviedb.org/3/find/${imdb}?external_source=imdb_id${v4 ? '' : '&api_key=' + encodeURIComponent(TMDB_KEY)}`;
    const found = await getJson<{ movie_results?: Array<{ id: number }>; tv_results?: Array<{ id: number }> }>(
      url,
      v4 ? { Authorization: `Bearer ${TMDB_KEY}` } : {},
    ).catch(() => null);
    id = (kind === 'series' ? found?.tv_results : found?.movie_results)?.[0]?.id ?? null;
  }
  if (id == null) {
    // Cinemeta carries TMDB ids for most titles.
    const meta = await getJson<{ meta?: { moviedb_id?: number } }>(`https://v3-cinemeta.strem.io/meta/${kind}/${imdb}.json`, {}).catch(() => null);
    id = meta?.meta?.moviedb_id ?? null;
  }
  tmdbCache.set(key, { id, at: Date.now() });
  if (tmdbCache.size > 5000) tmdbCache.delete(tmdbCache.keys().next().value!);
  return id;
}

/* ---------- routes ---------- */

const fastify = Fastify({ logger: true });

// PROVIDER_KEY: when set, the Core routes answer only with `Authorization: Bearer <key>`, so a
// module on its own server is not open to everyone. Health and the signed media routes stay open.
const PROVIDER_KEY = process.env.PROVIDER_KEY ?? '';
const KEYED_ROUTES = new Set(['/query', '/catalogs', '/catalog', '/meta']);
fastify.addHook('onRequest', async (request, reply) => {
  if (!PROVIDER_KEY || !KEYED_ROUTES.has(request.url.split('?')[0])) return;
  const got = Buffer.from(String(request.headers.authorization ?? ''));
  const want = Buffer.from(`Bearer ${PROVIDER_KEY}`);
  if (got.length !== want.length || !keyEqual(got, want)) return reply.code(401).send({ error: 'unauthorized' });
});

fastify.get('/health', async () => ({ status: 'ok', tmdb: Boolean(TMDB_KEY), publicUrl: PUBLIC_URL }));

fastify.get('/catalogs', async () => ({
  catalogs: [],
  provider: { id: 'cinejoy', name: 'Cinejoy' },
  sources: [{ id: 'cinejoy', name: 'Cinejoy', description: 'Фільми та серіали англійською, до 4K' }],
}));

fastify.post<{ Body: QueryRequest }>('/query', async (request) => {
  const { imdb, type, season, episode } = request.body ?? {};
  if (!imdb || !/^tt\d+$/.test(imdb)) return { items: [], streams: [] };
  const series = type === 'series' || (type !== 'movie' && season != null && episode != null);

  const tmdb = await tmdbIdFor(imdb, series ? 'series' : 'movie');
  if (!tmdb) return { items: [], streams: [] };
  const s = series ? season ?? 1 : undefined;
  const e = series ? episode ?? 1 : undefined;

  const live = (await serverList(SERVERS)).filter((x) => x.status === 'ok').map((x) => x.name);
  const order = SERVERS.filter((name) => live.includes(name));
  const found = await Promise.allSettled(
    order.map(async (server) => {
      const stream = await resolveServer(server, tmdb, s, e);
      return stream ? check(server, stream) : null;
    }),
  );
  const streams: Stream[] = [];
  found.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) streams.push(toStream(r.value, series));
    if (r.status === 'rejected') request.log.warn({ err: String(r.reason?.message ?? r.reason), server: order[i], imdb }, 'cinejoy server failed');
  });
  return { items: [], streams };
});

/** Playlists are rewritten so every URI comes back here; segments and subtitles are passed through. */
fastify.get<{ Querystring: { u?: string; s?: string } }>('/hls', async (request, reply) => {
  const target = request.query.u ?? '';
  if (!/^https:\/\//.test(target) || !signedOk(target, request.query.s ?? '')) return reply.code(403).send('not signed');
  const headers: Record<string, string> = { ...SITE_HEADERS };
  if (request.headers.range) headers.Range = String(request.headers.range);
  const upstream = await fetch(target, { headers, signal: AbortSignal.timeout(30000) });
  reply.header('Access-Control-Allow-Origin', '*');
  if (!upstream.ok || !upstream.body) {
    request.log.warn({ status: upstream.status, target: target.slice(0, 100) }, 'cdn refused');
    return reply.code(upstream.status || 502).send('upstream ' + upstream.status);
  }
  const path = new URL(target).pathname;
  const type = upstream.headers.get('content-type') ?? '';
  if (/\.m3u8$/i.test(path) || /mpegurl/i.test(type)) {
    const text = await upstream.text();
    return reply.header('Cache-Control', 'no-store').type('application/vnd.apple.mpegurl').send(rewritePlaylist(text, target));
  }
  if (/\.vtt$/i.test(path)) {
    return reply.header('Cache-Control', 'public, max-age=3600').type('text/vtt; charset=utf-8').send(await upstream.text());
  }

  // Segments come under picture names (.png, .jpg) and picture types: the first bytes tell.
  const reader = upstream.body.getReader();
  const first = await reader.read();
  const head = first.value ?? new Uint8Array();
  // Nebula serves its variant playlists under other names and an image type.
  if (head.length >= 7 && Buffer.from(head.subarray(0, 7)).toString('latin1') === '#EXTM3U') {
    const parts: Uint8Array[] = [head];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
    const text = Buffer.concat(parts).toString('utf8');
    return reply.header('Cache-Control', 'no-store').type('application/vnd.apple.mpegurl').send(rewritePlaylist(text, target));
  }
  const kind = head[0] === 0x47 ? 'video/mp2t' : 'video/mp4';
  const len = upstream.headers.get('content-length');
  if (len) reply.header('Content-Length', len);
  const range = upstream.headers.get('content-range');
  if (range) reply.code(206).header('Content-Range', range);
  async function* body() {
    if (head.length) yield head;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  }
  return reply.header('Cache-Control', 'public, max-age=3600').type(kind).send(Readable.from(body()));
});

fastify.listen({ port: PORT, host: '0.0.0.0' }).catch((err) => {
  fastify.log.error(err, 'Failed to start cinejoy-provider');
  process.exit(1);
});
