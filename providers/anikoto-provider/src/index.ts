import Fastify from 'fastify';
import { timingSafeEqual as keyEqual } from 'node:crypto';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { fromImdb, fromKitsu, warmList, type Target } from './mapping.js';
import { CDN_HEADERS, resolveMegaplay, type MegaplaySource } from './megaplay.js';

/**
 * Anikoto (anikototv.bz): anime in English, Japanese audio with subtitles and English dub.
 * The site's own pages need a captcha-signed `vrf`, but every episode plays in megaplay.buzz,
 * which takes an AniList id directly (megaplay.ts). IMDb and Kitsu ids are turned into AniList
 * ids with Fribb's anime-lists (mapping.ts).
 *
 * The CDN only answers with megaplay's Referer, which TVs cannot send, so playlists, segments
 * and subtitles go through /hls, which only opens URLs it signed.
 */

const PORT = Number(process.env.PORT ?? 5200);
const PUBLIC_URL = (process.env.ANIKOTO_PUBLIC_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, '');
const SECRET = process.env.ANIKOTO_SECRET || randomBytes(24).toString('hex');
const DUB = process.env.ANIKOTO_DUB !== '0';

interface QueryRequest {
  imdb?: string;
  id?: string;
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

const qualityOf = (res?: string) => {
  const h = Number(res?.split('x')[1] ?? 0);
  return h >= 2000 ? '2160p' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h >= 400 ? '480p' : h ? `${h}p` : undefined;
};

function toStream(src: MegaplaySource, series: boolean): Stream {
  return {
    id: `anikoto-${src.kind}`,
    title: [src.kind === 'dub' ? 'English дубляж' : 'Японська · субтитри', src.resolution].filter(Boolean).join(' · '),
    url: proxied(src.master),
    quality: qualityOf(src.resolution),
    source: 'Anikoto',
    ...(src.subtitles.length
      ? { subtitles: src.subtitles.map((s) => ({ url: proxied(s.url), lang: s.lang, label: s.label })) }
      : {}),
    ...(series ? { behaviorHints: { bingeGroup: `anikoto-${src.kind}` } } : {}),
  };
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

fastify.get('/health', async () => ({ status: 'ok', publicUrl: PUBLIC_URL }));

fastify.get('/catalogs', async () => ({
  catalogs: [],
  stream: { idPrefixes: ['kitsu:'] },
  provider: { id: 'anikoto', name: 'Anikoto' },
  sources: [{ id: 'anikoto', name: 'Anikoto', description: 'Аніме англійською: субтитри та дубляж', anime: true }],
}));

fastify.post<{ Body: QueryRequest }>('/query', async (request) => {
  const { imdb, id, type, season, episode } = request.body ?? {};
  let target: Target | null = null;
  let series = type === 'series' || (type !== 'movie' && season != null && episode != null);
  try {
    if (id && /^kitsu:\d+/.test(id)) {
      const [, k, ep] = id.split(':');
      series = ep != null;
      target = await fromKitsu(Number(k), ep ? Number(ep) : undefined);
    } else if (imdb && /^tt\d+$/.test(imdb)) {
      target = await fromImdb(imdb, series, season, episode);
    }
  } catch (err) {
    request.log.warn({ err: String((err as Error).message ?? err), imdb, id }, 'mapping failed');
  }
  if (!target) return { items: [], streams: [] };
  request.log.info({ imdb, id, season, episode, target }, 'mapped');

  const kinds: Array<'sub' | 'dub'> = DUB ? ['sub', 'dub'] : ['sub'];
  const found = await Promise.allSettled(kinds.map((k) => resolveMegaplay(target!.anilist, target!.episode, k)));
  const streams: Stream[] = [];
  found.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) streams.push(toStream(r.value, series));
    if (r.status === 'rejected') request.log.warn({ err: String(r.reason?.message ?? r.reason), kind: kinds[i], target }, 'megaplay failed');
  });
  return { items: [], streams };
});

/* Playlists are rewritten so every URI comes back here; segments and subtitles are passed through. */
fastify.get<{ Querystring: { u?: string; s?: string } }>('/hls', async (request, reply) => {
  const target = request.query.u ?? '';
  if (!/^https:\/\//.test(target) || !signedOk(target, request.query.s ?? '')) return reply.code(403).send('not signed');
  const upstream = await fetch(target, { headers: CDN_HEADERS, signal: AbortSignal.timeout(20000) });
  reply.header('Access-Control-Allow-Origin', '*');
  if (!upstream.ok || !upstream.body) {
    request.log.warn({ status: upstream.status, target: target.slice(0, 100) }, 'cdn refused');
    return reply.code(upstream.status || 502).send('upstream ' + upstream.status);
  }
  const path = new URL(target).pathname;
  if (/\.m3u8$/i.test(path)) {
    const text = await upstream.text();
    return reply.header('Cache-Control', 'no-store').type('application/vnd.apple.mpegurl').send(rewritePlaylist(text, target));
  }
  if (/\.vtt$/i.test(path)) {
    return reply.header('Cache-Control', 'public, max-age=3600').type('text/vtt; charset=utf-8').send(await upstream.text());
  }
  const len = upstream.headers.get('content-length');
  if (len) reply.header('Content-Length', len);
  // Segments carry .jpg/.js/.webp names but are MPEG-TS.
  return reply
    .header('Cache-Control', 'public, max-age=3600')
    .type('video/mp2t')
    .send(Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream));
});

warmList().catch((err) => fastify.log.warn({ err: String(err?.message ?? err) }, 'anime list not loaded yet'));

fastify.listen({ port: PORT, host: '0.0.0.0' }).catch((err) => {
  fastify.log.error(err, 'Failed to start anikoto-provider');
  process.exit(1);
});
