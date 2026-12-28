import Fastify from 'fastify';
import http from 'node:http';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * Ukrainian sources from lampa-ua (AnimeON + the eight DLE sites) inside StreamHub.
 *
 * The engine is not rewritten: vendor/ holds lampa-ua's online.js and
 * stremio/server.js as they are (scripts/sync-lampa-ua.sh copies them), and this
 * file only translates the canonical QueryRequest into the addon's own
 * /stream route and its Stremio answer back into canonical streams.
 *
 * Streams point at `/play/{token}`, which resolves the episode when the player
 * opens it. Those links must be reachable by the client, so their base is
 * LAMPA_UA_PUBLIC_URL (default: the public lampa-ua addon). The same route is
 * served here too, for a self-hosted public URL or local testing.
 */

const PORT = Number(process.env.PORT ?? 4900);
const PUBLIC_URL = (process.env.LAMPA_UA_PUBLIC_URL ?? 'https://ua-stremio.treamz.me').replace(/\/+$/, '');
const SOURCES = (process.env.LAMPA_UA_SOURCES ?? '').trim();

// The engine reads these once, at require time.
process.env.PUBLIC_URL = PUBLIC_URL;
process.env.STREAM_TIMEOUT_MS ??= '6500'; // Core gives every provider 8 s; the first call also fetches the card.

const here = path.dirname(fileURLToPath(import.meta.url));
const vendorDir = process.env.LAMPA_UA_DIR ?? path.join(here, '..', 'vendor');
const require = createRequire(import.meta.url);
const engine = require(path.join(vendorDir, 'stremio', 'server.js')) as {
  createServer: () => http.Server;
  parseId: (type: string, id: string) => EngineRef | null;
  getMeta: (ref: EngineRef) => Promise<EngineMeta>;
};

interface EngineRef {
  kind: string;
  id: string;
  season: number;
  episode: number;
  type: string;
}

interface EngineMeta {
  serial: boolean;
  year?: string;
  uk?: string[];
  base?: string[];
}

interface QueryRequest {
  query?: string;
  imdb?: string;
  imdbId?: string;
  type?: 'movie' | 'series' | 'any';
  year?: number;
  season?: number;
  episode?: number;
}

interface StremioStream {
  name?: string;
  title?: string;
  description?: string;
  url?: string;
  behaviorHints?: { notWebReady?: boolean; bingeGroup?: string; proxyHeaders?: { request?: Record<string, string> } };
}

// The engine's own HTTP server, on loopback only.
const engineServer = engine.createServer();
await new Promise<void>((resolve) => engineServer.listen(0, '127.0.0.1', resolve));
const enginePort = (engineServer.address() as AddressInfo).port;

function engineGet(pathname: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: enginePort, path: pathname }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

// Play tokens are base64 JSON of a few hundred characters; Fastify's default cap is 100.
const fastify = Fastify({ logger: true, maxParamLength: 4096 });

fastify.get('/health', async () => {
  const res = await engineGet('/health');
  return { status: res.status === 200 ? 'ok' : 'degraded', engine: JSON.parse(res.body || '{}') };
});

fastify.get<{ Params: { token: string } }>('/play/:token', async (request, reply) => {
  const res = await engineGet('/play/' + encodeURIComponent(request.params.token));
  if (res.status === 302 && res.headers.location) return reply.code(302).header('Cache-Control', 'no-store').redirect(res.headers.location);
  return reply.code(res.status).type('text/plain; charset=utf-8').send(res.body);
});

fastify.post<{ Body: QueryRequest }>('/query', async (request, reply) => {
  const body = request.body ?? {};
  const imdb = body.imdb ?? body.imdbId;
  if (!imdb || !/^tt\d+$/.test(imdb)) {
    // The engine finds titles from a card (IMDb → names, year, type); a bare title search is not its job.
    return { items: [], streams: [] };
  }

  const serial = body.type === 'series' || (body.type !== 'movie' && Boolean(body.season || body.episode));
  const type = serial ? 'series' : 'movie';
  const id = serial ? `${imdb}:${body.season || 1}:${body.episode || 1}` : imdb;

  try {
    const [res, meta] = await Promise.all([
      engineGet(`${SOURCES ? '/' + encodeURIComponent(SOURCES) : ''}/stream/${type}/${encodeURIComponent(id)}.json`),
      metaFor(type, id),
    ]);
    const data = JSON.parse(res.body || '{}') as { streams?: StremioStream[] };
    const streams = (data.streams ?? []).filter((s) => s.url).map((s, index) => toCanonical(s, index));

    const title = meta?.uk?.[0] ?? meta?.base?.[0];
    const item = {
      id: imdb,
      title: title ?? imdb,
      type,
      imdb,
      ...(meta?.year ? { year: Number(meta.year) } : {}),
      streams,
    };
    return { items: streams.length ? [item] : [], streams };
  } catch (error) {
    request.log.error({ err: error }, 'lampa-ua query failed');
    reply.code(502);
    return { error: (error as Error).message };
  }
});

async function metaFor(type: string, id: string): Promise<EngineMeta | null> {
  const ref = engine.parseId(type, id);
  if (!ref) return null;
  try {
    return await engine.getMeta(ref); // memoised: the /stream call above shares it
  } catch {
    return null;
  }
}

function toCanonical(s: StremioStream, index: number) {
  const hints = s.behaviorHints ?? {};
  const token = (s.url ?? '').split('/play/')[1] ?? String(index);
  return {
    id: 'lampa-ua-' + createHash('sha1').update(token).digest('hex').slice(0, 16),
    source: s.name ?? 'Українські джерела',
    title: s.description || s.name,
    url: s.url as string,
    ...(qualityOf(s.description) ? { quality: qualityOf(s.description) } : {}),
    behaviorHints: {
      notWebReady: hints.notWebReady,
      ...(hints.bingeGroup ? { bingeGroup: hints.bingeGroup } : {}),
      ...(hints.proxyHeaders ? { proxyHeaders: hints.proxyHeaders } : {}),
    },
  };
}

function qualityOf(text?: string): string | undefined {
  const m = String(text ?? '').match(/\b(2160p|1440p|1080p|720p|480p|360p|4K)\b/i);
  return m ? m[1] : undefined;
}

await fastify.listen({ port: PORT, host: '0.0.0.0' });
