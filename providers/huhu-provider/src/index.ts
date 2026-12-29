import Fastify from 'fastify';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { HUHU_URL, resolve, sources, type HuhuSource, type Resolved } from './huhu.js';

/**
 * HUHU.TO (huhu.to): films and series, mostly German dubs, some English and French, from
 * file hosts (VOE, Vidsonic, Doodstream, Veev…) that HUHU.TO's addon finds by IMDb id and
 * resolves (huhu.ts).
 *
 * /query resolves every link at once (within QUERY_BUDGET_MS) and lists only the ones that
 * gave a stream. The stream handed out is this provider's /play link, which resolves the page
 * again when played (cached for RESOLVE_TTL_MS), so a link in a Stremio list doesn't go stale
 * when the host's signed URL expires. VOE's URLs are bound to the address that resolved them
 * and Vidsonic's CDN wants its Referer, so playlists, segments and files go through /hls.
 */

const PORT = Number(process.env.PORT ?? 5500);
const PUBLIC_URL = (process.env.HUHU_PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, '');
const SECRET = process.env.HUHU_SECRET || randomBytes(24).toString('hex');
const QUERY_BUDGET_MS = Number(process.env.HUHU_QUERY_BUDGET_MS ?? 6500);
const RESOLVE_TTL_MS = Number(process.env.HUHU_RESOLVE_TTL_MS ?? 20 * 60_000);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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

/* ---------- names ---------- */

const HOSTS: Array<[RegExp, string]> = [
  [/voe|brittanytotalunder/i, 'VOE'],
  [/vidsonic/i, 'Vidsonic'],
  [/dood|d000d|ds2video|vide0|doply|vidply|myvidplay|playmogo|myplyvid/i, 'Doodstream'],
  [/veev/i, 'Veev'],
  [/filemoon/i, 'Filemoon'],
  [/mixdrop|m1xdrop|miixdrop/i, 'Mixdrop'],
  [/supervideo/i, 'Supervideo'],
  [/vidoza/i, 'Vidoza'],
  [/streamtape/i, 'Streamtape'],
];

function hostName(url: string): string {
  const host = new URL(url).hostname.replace(/^www\./, '');
  for (const [re, name] of HOSTS) if (re.test(host)) return name;
  return host.split('.').slice(-2, -1)[0] || host;
}

const LANGS: Record<string, string> = { de: '🇩🇪 Deutsch', en: '🇬🇧 English', fr: '🇫🇷 Français', it: '🇮🇹 Italiano', es: '🇪🇸 Español' };

function langOf(s: HuhuSource): string {
  const l = (s.languages ?? [])[0]?.toLowerCase();
  return l ? LANGS[l] ?? l.toUpperCase() : '';
}

/** "2160p", "800p", "HD" -> the buckets the adapters filter by. */
function qualityOf(q?: string): string | undefined {
  const m = /(\d{3,4})p/i.exec(q ?? '');
  if (!m) return undefined;
  const h = Number(m[1]);
  if (h >= 2000) return '2160p';
  if (h >= 1000) return '1080p';
  if (h >= 700) return '720p';
  if (h >= 400) return '480p';
  return `${h}p`;
}

/* ---------- resolving, cached ---------- */

const resolved = new Map<string, { at: number; value: Promise<Resolved | null> }>();

function resolveCached(page: string, timeoutMs: number, fresh = false): Promise<Resolved | null> {
  const hit = resolved.get(page);
  if (hit && !fresh && Date.now() - hit.at < RESOLVE_TTL_MS) return hit.value;
  const value = resolve(page, timeoutMs).catch(() => null);
  resolved.set(page, { at: Date.now(), value });
  value.then((v) => {
    // A failure is forgotten sooner, so a host that was down a minute is tried again.
    if (!v) setTimeout(() => resolved.get(page)?.value === value && resolved.delete(page), 2 * 60_000).unref();
  });
  if (resolved.size > 3000) resolved.delete(resolved.keys().next().value!);
  return value;
}

/* ---------- signed links ---------- */

const sign = (data: string) => createHmac('sha256', SECRET).update(data).digest('base64url').slice(0, 22);

function signedOk(data: string, sig: string): boolean {
  const want = Buffer.from(sign(data));
  const got = Buffer.from(String(sig ?? ''));
  return want.length === got.length && timingSafeEqual(want, got);
}

const isHls = (r: Resolved) => r.format === 'hls' || /\.m3u8(\?|$)/i.test(r.url);

function playLink(page: string, hls: boolean): string {
  return `${PUBLIC_URL}/play/${hls ? 'index.m3u8' : 'video.mp4'}?e=${encodeURIComponent(page)}&s=${sign('play|' + page)}`;
}

function packHeaders(h?: Record<string, string>): string {
  const keep: Record<string, string> = {};
  for (const [k, v] of Object.entries(h ?? {})) if (/^(referer|origin|cookie)$/i.test(k) && typeof v === 'string') keep[k.toLowerCase()] = v;
  return Object.keys(keep).length ? Buffer.from(JSON.stringify(keep)).toString('base64url') : '';
}

function hlsLink(url: string, h: string, file: string): string {
  return `${PUBLIC_URL}/hls/${file}?u=${encodeURIComponent(url)}&h=${h}&s=${sign(url + '|' + h)}`;
}

function rewritePlaylist(text: string, base: string, h: string): string {
  const wrap = (ref: string) => {
    try {
      const url = new URL(ref, base);
      // VOE's hls2-c playlists name segments bare ("seg-1-v1.m4s") while its CDN wants the
      // playlist's token on them too: a relative name without a query gets the playlist's.
      if (!/^[a-z]+:\/\//i.test(ref) && !ref.includes('?')) url.search = new URL(base).search;
      const abs = url.toString();
      // Players pick the demuxer by the name, so a segment keeps its extension (.ts, .m4s…).
      const ext = /\.([a-z0-9]{2,4})$/i.exec(new URL(abs).pathname)?.[1]?.toLowerCase();
      return hlsLink(abs, h, ext === 'm3u8' ? 'index.m3u8' : `seg.${ext && ext !== 'html' ? ext : 'ts'}`);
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

function upstreamHeaders(h: string, range?: string): Record<string, string> {
  let extra: Record<string, string> = {};
  if (h) {
    try {
      extra = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    } catch {}
  }
  const out: Record<string, string> = { 'User-Agent': UA, ...extra };
  if (range) out.Range = range;
  return out;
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
  if (got.length !== want.length || !timingSafeEqual(got, want)) return reply.code(401).send({ error: 'unauthorized' });
});

fastify.get('/health', async () => ({ status: 'ok', huhu: HUHU_URL, publicUrl: PUBLIC_URL }));

fastify.get('/catalogs', async () => ({
  catalogs: [],
  provider: { id: 'huhu', name: 'HUHU.TO' },
  sources: [{ id: 'huhu', name: 'HUHU.TO', description: 'Films and series, mostly German dubs (VOE, Vidsonic, Doodstream, Veev)' }],
}));

fastify.post<{ Body: QueryRequest }>('/query', async (request) => {
  const started = Date.now();
  const { imdb, type, season, episode } = request.body ?? {};
  if (!imdb || !/^tt\d+$/.test(imdb)) return { items: [], streams: [] };
  const series = type === 'series' || (type !== 'movie' && season != null && episode != null);

  let list: HuhuSource[];
  try {
    list = await sources(imdb, series ? season ?? 1 : undefined, series ? episode ?? 1 : undefined);
  } catch (err) {
    request.log.warn({ err: String((err as Error).message), imdb }, 'huhu sources failed');
    return { items: [], streams: [], error: 'huhu unavailable' };
  }
  const seenPage = new Set<string>();
  list = list.filter((s) => !seenPage.has(s.url) && seenPage.add(s.url));

  // Every link at once; whatever has resolved when the budget runs out is listed.
  const budget = Math.max(1500, QUERY_BUDGET_MS - (Date.now() - started));
  const done = new Map<string, Resolved | null>();
  await Promise.race([
    Promise.allSettled(list.map((s) => resolveCached(s.url, budget).then((r) => void done.set(s.url, r)))),
    new Promise((r) => setTimeout(r, budget)),
  ]);

  const streams: Stream[] = [];
  const seenStream = new Set<string>();
  for (const s of list) {
    const r = done.get(s.url);
    if (!r || seenStream.has(r.url)) continue;
    seenStream.add(r.url);
    const host = hostName(s.url);
    const lang = langOf(s);
    const quality = qualityOf(s.quality);
    const subs = (r.subtitles ?? [])
      .filter((x) => x && typeof x.url === 'string')
      .map((x) => ({ url: x.url, lang: String(x.lang ?? x.language ?? 'und'), label: x.label ?? x.name }));
    streams.push({
      id: `huhu-${host.toLowerCase()}-${streams.length}`,
      title: [host, lang, quality ?? (s.quality && !/^\d+p$/i.test(s.quality) ? s.quality : '')].filter(Boolean).join(' · '),
      url: playLink(s.url, isHls(r)),
      quality,
      source: 'HUHU.TO',
      ...(subs.length ? { subtitles: subs } : {}),
      ...(series ? { behaviorHints: { bingeGroup: `huhu-${host.toLowerCase()}-${(s.languages ?? [])[0] ?? ''}` } } : {}),
    });
  }
  // German first is HUHU.TO's order; within that, the higher quality first.
  const rank = (q?: string) => -(Number(/(\d+)/.exec(q ?? '')?.[1]) || 0);
  const langRank = (t: string) => (t.includes('Deutsch') ? 0 : t.includes('English') ? 1 : 2);
  streams.sort((a, b) => langRank(a.title) - langRank(b.title) || rank(a.quality) - rank(b.quality));
  request.log.info({ imdb, season, episode, links: list.length, streams: streams.length, ms: Date.now() - started }, 'huhu query');
  return { items: [], streams };
});

/** The page resolved now (or from the cache): HLS gets its master playlist, files a redirect. */
fastify.get<{ Params: { file: string }; Querystring: { e?: string; s?: string } }>('/play/:file', async (request, reply) => {
  const page = request.query.e ?? '';
  if (!/^https?:\/\//.test(page) || !signedOk('play|' + page, request.query.s ?? '')) return reply.code(403).send('not signed');
  reply.header('Access-Control-Allow-Origin', '*');
  let r = await resolveCached(page, 15000);
  let master: Response | null = null;
  if (r && isHls(r)) {
    master = await fetch(r.url, { headers: upstreamHeaders(packHeaders(r.headers)), signal: AbortSignal.timeout(15000) }).catch(() => null);
    // A link that expired in the cache: once more, fresh.
    if (!master?.ok) {
      r = await resolveCached(page, 15000, true);
      master = r && isHls(r) ? await fetch(r.url, { headers: upstreamHeaders(packHeaders(r.headers)), signal: AbortSignal.timeout(15000) }).catch(() => null) : null;
    }
  }
  if (!r) return reply.code(404).send('gone');
  const h = packHeaders(r.headers);
  if (!isHls(r)) return reply.redirect(hlsLink(r.url, h, 'video.mp4'));
  if (!master?.ok) return reply.code(502).send('upstream ' + (master?.status ?? 'error'));
  const text = await master.text();
  return reply.header('Cache-Control', 'no-store').type('application/vnd.apple.mpegurl').send(rewritePlaylist(text, master.url || r.url, h));
});

/** Playlists are rewritten so every URI comes back here; segments and files are passed through. */
fastify.get<{ Params: { file: string }; Querystring: { u?: string; h?: string; s?: string } }>('/hls/:file', async (request, reply) => {
  const target = request.query.u ?? '';
  const h = request.query.h ?? '';
  if (!/^https?:\/\//.test(target) || !signedOk(target + '|' + h, request.query.s ?? '')) return reply.code(403).send('not signed');
  const upstream = await fetch(target, {
    headers: upstreamHeaders(h, request.headers.range ? String(request.headers.range) : undefined),
    signal: AbortSignal.timeout(30000),
  }).catch(() => null);
  reply.header('Access-Control-Allow-Origin', '*');
  if (!upstream || !upstream.ok || !upstream.body) {
    request.log.warn({ status: upstream?.status, target: target.slice(0, 100) }, 'cdn refused');
    return reply.code(upstream?.status || 502).send('upstream ' + (upstream?.status ?? 'error'));
  }
  const reader = upstream.body.getReader();
  const first = await reader.read();
  const head = first.value ?? new Uint8Array();
  if (head.length >= 7 && Buffer.from(head.subarray(0, 7)).toString('latin1') === '#EXTM3U') {
    const parts: Uint8Array[] = [head];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
    const text = Buffer.concat(parts).toString('utf8');
    return reply.header('Cache-Control', 'no-store').type('application/vnd.apple.mpegurl').send(rewritePlaylist(text, upstream.url || target, h));
  }
  const type = upstream.headers.get('content-type') ?? '';
  const kind = head[0] === 0x47 ? 'video/mp2t' : /video|audio|octet/.test(type) ? type : 'video/mp4';
  const len = upstream.headers.get('content-length');
  if (len) reply.header('Content-Length', len);
  const range = upstream.headers.get('content-range');
  if (range) reply.code(206).header('Content-Range', range);
  reply.header('Accept-Ranges', 'bytes');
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
  fastify.log.error(err, 'Failed to start huhu-provider');
  process.exit(1);
});
