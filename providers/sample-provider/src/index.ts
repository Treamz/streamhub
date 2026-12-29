import Fastify from 'fastify';
import { timingSafeEqual as keyEqual } from 'node:crypto';

interface QueryRequest {
  query?: string;
  imdb?: string;
  imdbId?: string;
  imdbid?: string;
  type?: 'movie' | 'series' | 'any';
  year?: number;
  season?: number;
  episode?: number;
  limit?: number;
}

const PORT = Number(process.env.PORT ?? 4000);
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

const MOCK_ITEMS = [
  {
    id: 'tt0133093',
    imdb: 'tt0133093',
    title: 'The Matrix',
    type: 'movie',
    year: 1999,
    overview: 'A hacker learns about the true nature of his reality.',
    poster: 'https://image.tmdb.org/t/p/w500/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
    streams: [
      {
        id: 'matrix-hd',
        title: 'HD',
        url: 'https://example.com/matrix/1080p.m3u8',
        quality: '1080p',
        source: 'sample-provider',
      },
    ],
  },
  {
    id: 'tt2911666',
    imdb: 'tt2911666',
    title: 'John Wick',
    type: 'movie',
    year: 2014,
    overview: 'An ex-hitman comes out of retirement.',
    poster: 'https://image.tmdb.org/t/p/w500/fZPSd91yGE9fCcCe6OoQr6E3Bev.jpg',
    streams: [
      {
        id: 'john-wick-hd',
        title: 'HD',
        url: 'https://example.com/johnwick/1080p.m3u8',
        quality: '1080p',
        source: 'sample-provider',
      },
    ],
  },
];

fastify.get('/health', async () => ({ status: 'ok' }));

fastify.post<{ Body: QueryRequest }>('/query', async (request, reply) => {
  const { query, imdb, imdbId, imdbid, type, year, limit = 10 } = request.body ?? {};
  const imdbNormalized = imdb ?? imdbId ?? imdbid;
  if (!query && !imdbNormalized) {
    reply.code(400);
    return { error: 'Provide at least query or imdb' };
  }

  let results = MOCK_ITEMS;
  if (imdbNormalized) {
    results = results.filter((item) => item.imdb === imdbNormalized);
  }
  if (query) {
    const lowered = query.toLowerCase();
    results = results.filter((item) => item.title.toLowerCase().includes(lowered));
  }
  if (type && type !== 'any') {
    results = results.filter((item) => item.type === type);
  }
  if (year) {
    results = results.filter((item) => item.year === year);
  }

  return {
    items: results.slice(0, limit),
    streams: results.flatMap((i) => i.streams ?? []),
  };
});

fastify.listen({ port: PORT, host: '0.0.0.0' })
  .catch((err) => {
    fastify.log.error(err, 'Failed to start provider');
    process.exit(1);
  });
