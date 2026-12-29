import Fastify from 'fastify';
import { timingSafeEqual as keyEqual } from 'node:crypto';
import { resolveVidrift, type VidriftStream } from './vidrift.js';
import { bestPerVoice, resolveVidora, type VidoraTrack } from './vidora.js';
import { fetchUpstream, photoBytes, proxied, resolveVidsrc, rewritePlaylist as rewriteVidsrcPlaylist, signedOk } from './vidsrc.js';

/**
 * SweetFox (sweetfox.st) has no videos of its own: it embeds third-party players by TMDB id.
 * Most of them hide the stream behind tokens, WASM and decoy answers. Two are used here:
 * cinezo's "Jennifer 4K" server (punkflix.net, plain JSON per TMDB id) and vsembed (vidsrc,
 * see vidsrc.ts).
 *
 * punkflix playlists and subtitles only open with a browser User-Agent and cinezo's Referer;
 * segments open without them and the links are not bound to an IP. So clients get playlists
 * (and subtitles) through this provider's /hls and /sub routes, and segments straight from the CDN.
 */

const PORT = Number(process.env.PORT ?? 5100);
const PUBLIC_URL = (process.env.SWEETFOX_PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, '');
const API = (process.env.PUNKFLIX_URL ?? 'https://punkflix.net').replace(/\/+$/, '');
const TMDB_KEY = (process.env.TMDB_API_KEY ?? '').trim();
const USER_AGENT =
  process.env.SWEETFOX_USER_AGENT ??
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';
const PLAYER = 'https://player.cinezo.live';
const UPSTREAM_HEADERS: Record<string, string> = { 'User-Agent': USER_AGENT, Referer: PLAYER + '/', Origin: PLAYER };
const ALLOWED_HOSTS = /(^|\.)punkflix\.net$/i;
const TIMEOUT_MS = Number(process.env.SWEETFOX_TIMEOUT_MS ?? 6000);
const VIDSRC = process.env.SWEETFOX_VIDSRC !== '0';
const VIDORA = process.env.SWEETFOX_VIDORA !== '0';
const VIDRIFT = process.env.SWEETFOX_VIDRIFT !== '0';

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

interface PunkflixAnswer {
  title?: string;
  year?: number;
  series?: string;
  quality?: { resolution?: string; video_codec?: string; hdr?: string };
  stream?: { hls?: string | null; original?: string | null };
  audio?: Array<{ language?: string; title?: string }>;
  subtitles?: Array<{ language?: string; title?: string; url?: string }>;
}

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

// Capabilities for Core: no catalogs, one source users can switch on or off.
fastify.get('/catalogs', async () => ({
  catalogs: [],
  provider: { id: 'sweetfox', name: 'SweetFox' },
  sources: [{ id: 'sweetfox', name: 'SweetFox', description: 'Фільми та серіали англійською, до 4K' }],
}));

fastify.post<{ Body: QueryRequest }>('/query', async (request, reply) => {
  const { imdb, type, season, episode } = request.body ?? {};
  if (!imdb || !/^tt\d+$/.test(imdb)) return { items: [], streams: [] };
  const series = type === 'series' || (type !== 'movie' && season != null && episode != null);

  try {
    const tmdb = await tmdbIdFor(imdb, series ? 'series' : 'movie');
    if (!tmdb) return { items: [], streams: [] };
    const s = series ? season ?? 1 : undefined;
    const e = series ? episode ?? 1 : undefined;
    const path = series ? `tv/${tmdb}/${s}/${e}` : `movie/${tmdb}`;
    const [punk, vidsrc, vidora, vidrift] = await Promise.allSettled([
      getJson<PunkflixAnswer>(`${API}/${path}.json`, UPSTREAM_HEADERS),
      VIDSRC ? resolveVidsrc(tmdb, s, e) : Promise.resolve(null),
      VIDORA ? resolveVidora(tmdb, s, e) : Promise.resolve([] as VidoraTrack[]),
      VIDRIFT ? resolveVidrift(tmdb, s, e) : Promise.resolve(null),
    ]);
    if (vidrift.status === 'rejected') request.log.warn({ err: String(vidrift.reason?.message ?? vidrift.reason), imdb }, 'vidrift failed');
    if (vidora.status === 'rejected') request.log.warn({ err: String(vidora.reason?.message ?? vidora.reason), imdb }, 'vidora failed');
    if (punk.status === 'rejected') request.log.warn({ err: String(punk.reason?.message ?? punk.reason), imdb }, 'punkflix failed');
    if (vidsrc.status === 'rejected') request.log.warn({ err: String(vidsrc.reason?.message ?? vidsrc.reason), imdb }, 'vidsrc failed');
    const answer = punk.status === 'fulfilled' ? punk.value : null;
    const vs = vidsrc.status === 'fulfilled' ? vidsrc.value : null;
    const streams = [
      ...(answer ? toStreams(answer, series) : []),
      ...(vidora.status === 'fulfilled' ? vidoraStreams(vidora.value, series) : []),
      ...(vidrift.status === 'fulfilled' && vidrift.value ? [vidriftStream(vidrift.value, series)] : []),
      ...(vs ? vidsrcStreams(vs, series) : []),
    ];
    if (!streams.length) return { items: [], streams: [] };
    const item = {
      id: `sweetfox:${path}`,
      title: answer?.series ?? answer?.title ?? vs?.title ?? imdb,
      type: series ? 'series' : 'movie',
      imdb,
      ...(answer?.year ? { year: answer.year } : {}),
      streams,
    };
    return { items: [item], streams };
  } catch (err) {
    request.log.warn({ err: (err as Error).message, imdb }, 'sweetfox query failed');
    reply.code(502);
    return { error: (err as Error).message };
  }
});

function toStreams(answer: PunkflixAnswer, series: boolean): Stream[] {
  const hls = answer.stream?.hls || answer.stream?.original;
  if (!hls || !isAllowed(hls)) return [];
  const audio = (answer.audio ?? [])
    .map((a) => (a.title ? a.title.split(' / ')[0] : a.language) ?? '')
    .filter((a) => a && a !== 'und');
  const details = [
    answer.quality?.resolution,
    answer.quality?.hdr && answer.quality.hdr !== 'SDR' ? answer.quality.hdr : '',
    audio.length ? '🔊 ' + [...new Set(audio)].join(', ') : '',
  ].filter(Boolean).join(' · ');
  const subtitles = (answer.subtitles ?? [])
    .filter((s) => s.url && isAllowed(s.url))
    .map((s) => ({
      url: `${PUBLIC_URL}/sub?u=${encodeURIComponent(s.url!)}`,
      lang: s.language ?? 'und',
      ...(s.title ? { label: s.title } : {}),
    }));
  return [{
    id: 'sweetfox-punkflix',
    title: ['Jennifer', details].filter(Boolean).join(' · '),
    url: `${PUBLIC_URL}/hls?u=${encodeURIComponent(hls)}`,
    quality: qualityOf(answer.quality?.resolution),
    source: 'SweetFox',
    ...(subtitles.length ? { subtitles } : {}),
    ...(series ? { behaviorHints: { bingeGroup: 'sweetfox-punkflix' } } : {}),
  }];
}

const MODE_LABEL: Record<string, string> = { original: 'оригінал', sub: 'субтитри', dub: 'дубляж' };

function vidoraStreams(tracks: VidoraTrack[], series: boolean): Stream[] {
  return bestPerVoice(tracks).map((t, i) => {
    const voice = t.mode === 'original' || !t.lang || t.lang === 'Original'
      ? 'Original'
      : `${t.lang} ${MODE_LABEL[t.mode ?? ''] ?? t.mode ?? ''}`.trim();
    return {
      id: `sweetfox-vidora-${i}`,
      title: ['Vidora', voice, t.codec === 'hevc' ? 'HEVC' : ''].filter(Boolean).join(' · '),
      url: t.url,
      quality: t.quality,
      source: 'SweetFox',
      ...(series ? { behaviorHints: { bingeGroup: `sweetfox-vidora-${t.lang}-${t.mode}` } } : {}),
    };
  });
}

function vidriftStream(v: VidriftStream, series: boolean): Stream {
  return {
    id: 'sweetfox-vidrift',
    title: ['VidRift', v.resolution, v.audio.length ? '🔊 ' + v.audio.join(', ') : ''].filter(Boolean).join(' · '),
    url: v.url,
    quality: qualityOf(v.resolution),
    source: 'SweetFox',
    ...(series ? { behaviorHints: { bingeGroup: 'sweetfox-vidrift' } } : {}),
  };
}

function vidsrcStreams(vs: NonNullable<Awaited<ReturnType<typeof resolveVidsrc>>>, series: boolean): Stream[] {
  // The release name ("Inception.2010.1080p.BrRip.x264.YIFY.mp4") says more than the server number.
  const release = vs.fileName?.split('/').pop()?.replace(/\.(mp4|mkv|avi)$/i, '');
  return vs.streams.map((st, i) => ({
    id: `sweetfox-vidsrc-${i}`,
    title: ['VidSrc' + (vs.streams.length > 1 ? ` ${i + 1}` : ''), st.resolution, release].filter(Boolean).join(' · '),
    url: proxied(PUBLIC_URL, st.url),
    quality: qualityOf(st.resolution) ?? qualityFromName(release),
    source: 'SweetFox',
    ...(series ? { behaviorHints: { bingeGroup: `sweetfox-vidsrc-${i}` } } : {}),
  }));
}

function qualityFromName(name?: string): string | undefined {
  const m = name?.match(/(2160|1080|720|480)p/i);
  return m ? `${m[1]}p` : undefined;
}

function qualityOf(resolution?: string): string | undefined {
  const m = resolution?.match(/^(\d+)x(\d+)$/);
  if (!m) return undefined;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (w >= 3200 || h >= 1800) return '2160p';
  if (w >= 1800 || h >= 1000) return '1080p';
  if (w >= 1200 || h >= 700) return '720p';
  return '480p';
}

/* ---------- IMDb → TMDB ---------- */

const tmdbCache = new Map<string, { id: number | null; at: number }>();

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
    const meta = await getJson<{ meta?: { moviedb_id?: number } }>(
      `https://v3-cinemeta.strem.io/meta/${kind}/${imdb}.json`,
      {},
    ).catch(() => null);
    id = meta?.meta?.moviedb_id ?? null;
  }
  tmdbCache.set(key, { id, at: Date.now() });
  if (tmdbCache.size > 5000) tmdbCache.delete(tmdbCache.keys().next().value!);
  return id;
}

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T | null> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${new URL(url).host} status ${res.status}`);
  return (await res.json()) as T;
}

/* ---------- Playlist and subtitle proxy ---------- */

function isAllowed(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ALLOWED_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
}

/** Playlists go through /hls again; everything else (segments, keys, init) points at the CDN. */
function rewritePlaylist(text: string, base: string): string {
  const resolve = (ref: string) => {
    try {
      const abs = new URL(ref, base);
      return /\.m3u8$/i.test(abs.pathname)
        ? `${PUBLIC_URL}/hls?u=${encodeURIComponent(abs.toString())}`
        : abs.toString();
    } catch {
      return ref;
    }
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_m, ref) => `URI="${resolve(ref)}"`);
      return resolve(t);
    })
    .join('\n');
}

fastify.get<{ Querystring: { u?: string } }>('/hls', async (request, reply) => {
  const target = request.query.u ?? '';
  if (!isAllowed(target)) return reply.code(403).send('host not allowed');
  const upstream = await fetch(target, { headers: UPSTREAM_HEADERS, signal: AbortSignal.timeout(15000) });
  const text = await upstream.text();
  reply.header('Access-Control-Allow-Origin', '*').header('Cache-Control', 'no-store');
  if (!upstream.ok || !text.startsWith('#EXTM3U')) {
    request.log.warn({ status: upstream.status, target: target.slice(0, 100) }, 'punkflix playlist refused');
    return reply.code(upstream.ok ? 502 : upstream.status).send('upstream ' + upstream.status);
  }
  return reply.type('application/vnd.apple.mpegurl').send(rewritePlaylist(text, upstream.url || target));
});

fastify.get<{ Querystring: { u?: string } }>('/sub', async (request, reply) => {
  const target = request.query.u ?? '';
  if (!isAllowed(target)) return reply.code(403).send('host not allowed');
  const upstream = await fetch(target, { headers: UPSTREAM_HEADERS, signal: AbortSignal.timeout(15000) });
  reply.header('Access-Control-Allow-Origin', '*').header('Cache-Control', 'public, max-age=3600');
  if (!upstream.ok) return reply.code(upstream.status).send('upstream ' + upstream.status);
  return reply.type('text/vtt; charset=utf-8').send(Buffer.from(await upstream.arrayBuffer()));
});

/* vidsrc: playlists get the token stamped and are rewritten; segments lose the JPEG put in front. */
fastify.get<{ Querystring: { u?: string; s?: string } }>('/vs', async (request, reply) => {
  const target = request.query.u ?? '';
  if (!/^https:\/\//.test(target) || !signedOk(target, request.query.s ?? '')) return reply.code(403).send('not signed');
  const upstream = await fetchUpstream(target);
  reply.header('Access-Control-Allow-Origin', '*');
  if (!upstream.ok) {
    request.log.warn({ status: upstream.status, target: target.slice(0, 100) }, 'vidsrc upstream refused');
    return reply.code(upstream.status).send('upstream ' + upstream.status);
  }
  const cut = photoBytes(target);
  const type = upstream.headers.get('content-type') ?? '';
  if (!cut && !/image|video|octet/i.test(type)) {
    const text = await upstream.text();
    if (text.startsWith('#EXTM3U')) {
      return reply.header('Cache-Control', 'no-store').type('application/vnd.apple.mpegurl').send(rewriteVidsrcPlaylist(text, target, PUBLIC_URL));
    }
    return reply.type(type || 'text/plain').send(text);
  }
  const body = Buffer.from(await upstream.arrayBuffer());
  const data = cut && body.length > cut ? body.subarray(cut) : body;
  return reply
    .header('Cache-Control', 'public, max-age=3600')
    .type(cut ? 'video/mp2t' : type || 'application/octet-stream')
    .send(data);
});

fastify.listen({ port: PORT, host: '0.0.0.0' }).catch((err) => {
  fastify.log.error(err, 'Failed to start sweetfox-provider');
  process.exit(1);
});
