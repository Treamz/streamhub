import Fastify from 'fastify';
import { timingSafeEqual as keyEqual } from 'node:crypto';
import { GENRES, LISTS, listPage, warmList } from './anilist.js';

/**
 * Anime catalogs for the Stremio board that belong to no source: new episodes, trending, this
 * season, top rated and movies, from AniList (anilist.ts). Every title carries its IMDb id, so
 * Stremio shows Cinemeta's card and every source answers its streams. No streams of its own.
 */

const PORT = Number(process.env.PORT ?? 5400);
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

fastify.get('/health', async () => ({ status: 'ok' }));

fastify.get('/catalogs', async () => ({
  provider: { id: 'anime', name: 'Anime' },
  catalogs: LISTS.map((l) => ({
    id: l.id,
    type: l.type,
    name: l.name,
    extra: [...(l.genres ? [{ name: 'genre', options: GENRES }] : []), { name: 'skip' }],
  })),
}));

fastify.post<{ Body: { type?: string; id: string; genre?: string; skip?: number } }>('/catalog', async (request, reply) => {
  const { id, type, genre, skip } = request.body ?? ({} as { id: string });
  const spec = LISTS.find((l) => l.id === id && (!type || l.type === type));
  if (!spec) {
    reply.code(404);
    return { items: [] };
  }
  try {
    return { items: await listPage(spec, Math.max(0, Number(skip) || 0), genre && GENRES.includes(genre) ? genre : undefined) };
  } catch (err) {
    request.log.warn({ err, id }, 'anime catalog failed');
    reply.code(502);
    return { items: [] };
  }
});

// Catalogs only: no streams.
fastify.post('/query', async () => ({ items: [], streams: [] }));

fastify.listen({ port: PORT, host: '0.0.0.0' }).then(() => {
  warmList().catch((err) => fastify.log.warn({ err }, 'anime list warm-up failed'));
});
