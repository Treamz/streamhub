import Fastify from 'fastify';
import { timingSafeEqual as keyEqual } from 'node:crypto';
import cors from '@fastify/cors';
import { formatToType, slugFor, type MediaLink } from './page-helpers.js';
import { displayTitle, findByImdb, searchItems, watchPage } from './remote.js';
import { collectEntries } from './resolve.js';
import { throughProxy } from './proxy-streams.js';
import { registerStreamProxy } from './stream-proxy.js';
import { PUBLIC_URL } from './edge-helpers.js';
import type { Item, QueryRequest, Stream, Track, WatchSource } from './types.js';

const PORT = Number(process.env.PORT ?? 4700);
const SEARCH_LIMIT = Number(process.env.MIRURO_SEARCH_LIMIT ?? 10);
const DUB_ENV = process.env.MIRURO_INCLUDE_DUB;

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
await fastify.register(cors, { origin: '*', methods: ['GET', 'HEAD', 'OPTIONS'] });

fastify.get('/health', async () => ({ status: 'ok' }));

// Capabilities for Core: no catalogs, one source users can switch on or off.
fastify.get('/catalogs', async () => ({
  catalogs: [],
  provider: { id: 'miruro', name: 'Miruro' },
  sources: [{ id: 'miruro', name: 'Miruro', description: 'Аніме англійською: субтитри та дубляж', anime: true }],
}));
registerStreamProxy(fastify);

fastify.post<{ Body: QueryRequest }>('/query', async (request, reply) => {
  const { query, imdb, href, limit = SEARCH_LIMIT, season, episode, year } = request.body ?? {};

  if (!query && !imdb && !href) {
    reply.code(400);
    return { error: 'Provide query, imdb or href' };
  }

  try {
    const items = await collectItems({ query, imdb, href, limit, year });
    if (!items.length) return { items: [], streams: [] };

    const target = items[0];
    const link = linkOf(target.id);
    if (!link) return { items, streams: [] };

    const origin = originOf(request);
    const source: WatchSource = { id: link.id, slug: link.slug, season, episode: episode ?? 1, audio: 'sub' };
    const streams = await resolveStreams(source, origin);
    target.streams = streams;
    return { items, streams };
  } catch (error) {
    request.log.error({ err: error }, 'miruro query failed');
    reply.code(502);
    return { error: (error as Error).message };
  }
});

interface CollectInput {
  query?: string;
  imdb?: string;
  href?: string;
  limit: number;
  year?: number;
}

async function collectItems(input: CollectInput): Promise<Item[]> {
  let links: MediaLink[] = [];

  if (input.href) {
    const link = linkFromHref(input.href);
    if (link) links = [link];
  } else if (input.imdb) {
    const link = await findByImdb(input.imdb, input.query, input.year);
    if (link) links = [link];
    else if (input.query) links = await searchItems(input.query, input.limit);
  } else if (input.query) {
    links = await searchItems(input.query, input.limit);
  }

  if (!links.length && input.query) links = await searchItems(input.query, input.limit);

  const items = links.map(toItem);
  return input.year ? items.filter((item) => item.year === input.year) : items;
}

function toItem(link: MediaLink): Item {
  return {
    id: makeId(link),
    title: displayTitle(link),
    type: formatToType(link.format),
    year: link.year,
    imdb: link.imdb,
    poster: link.poster,
    streams: [],
  };
}

/** Item ids stay opaque to clients but carry what the resolve step needs. */
function makeId(link: MediaLink): string {
  const slug = link.slug || slugFor(link.title);
  return link.id + ':' + slug;
}

function linkOf(id: string): MediaLink | null {
  const match = id.match(/^([A-Za-z0-9_-]{32}):([A-Za-z0-9_-]+)$/);
  if (!match) return null;
  return { id: match[1], slug: match[2], title: match[2], type: 'series' };
}

function linkFromHref(href: string): MediaLink | null {
  const match =
    href.match(/\/info\/([A-Za-z0-9_-]{32})\/([A-Za-z0-9_-]+)/) ??
    href.match(/^([A-Za-z0-9_-]{32}):([A-Za-z0-9_-]+)$/);
  if (!match) return null;
  return { id: match[1], slug: match[2], title: match[2], type: 'series' };
}

function originOf(request: { headers: Record<string, unknown>; protocol?: string }): string {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = (request.headers['x-forwarded-proto'] as string) ?? request.protocol ?? 'http';
  const host = request.headers['x-forwarded-host'] ?? request.headers.host;
  return proto + '://' + String(host);
}

async function resolveStreams(source: WatchSource, origin: string): Promise<Stream[]> {
  const tracks = wantedTracks(source);
  const wanted = tracks[0];

  let page = await watchPage(source.id, source.slug, source.episode ?? 1, wanted === 'dub' ? 'dub' : 'sub');
  let available = availableTracks(page.watch);
  if (!available.length) {
    page = await watchPage(source.id, source.slug, source.episode ?? 1, wanted === 'dub' ? 'sub' : 'dub');
    available = availableTracks(page.watch);
  }
  if (!available.length) return [];

  const primary = available.includes(wanted) ? wanted : available.includes('sub') ? 'sub' : available[0];
  const entries = collectEntries(page.watch, primary);
  if (!entries.length) return [];

  return throughProxy(source, entries, page.watch, primary, origin);
}

function wantedTracks(source: WatchSource): Track[] {
  const audio = source.audio ?? 'sub';
  if (audio === 'dub') return ['dub', 'sub'];
  if (DUB_ENV === 'mixed') return ['sub', 'dub'];
  return ['sub'];
}

function availableTracks(watch: { sub?: unknown; dub?: unknown } | null): Track[] {
  if (!watch) return [];
  const tracks: Track[] = [];
  if (Array.isArray((watch.sub as { providers?: unknown[] } | undefined)?.providers)) tracks.push('sub');
  if (Array.isArray((watch.dub as { providers?: unknown[] } | undefined)?.providers)) tracks.push('dub');
  return tracks;
}

fastify
  .listen({ port: PORT, host: '0.0.0.0' })
  .catch((error) => {
    fastify.log.error(error, 'Failed to start miruro-provider');
    process.exit(1);
  });
