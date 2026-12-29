import Fastify from 'fastify';
import fetch from 'node-fetch';
import { isConfigSegment, parseConfig, qualityGroup, qualityRank, resolveConfig, sourceRank, type AddonConfig } from './config.js';
import { saveConfig, type ModuleRef } from './store.js';
import { pageData, readWebAsset, renderConfigurePage, type PageState } from './configure-page.js';

const PORT = Number(process.env.PORT ?? 7000);
const CORE_URL = process.env.CORE_URL ?? 'http://core:8080';
const ADDON_ID = process.env.STREMIO_ID ?? 'org.streamhub';
const ADDON_NAME = process.env.STREMIO_NAME ?? 'StreamHub';
const LOGO = process.env.STREMIO_LOGO ?? '';
/** Public base of this adapter (the manifest's logo must be an absolute URL). */
const PUBLIC_URL = (process.env.STREMIO_PUBLIC_URL ?? '').replace(/\/+$/, '');

// Stremio puts catalog extras (an URL-encoded Cyrillic search) in one path segment.
const fastify = Fastify({ logger: true, maxParamLength: 2000 });

interface CanonicalItem {
  id: string;
  title: string;
  type: 'movie' | 'series';
  year?: number;
  poster?: string;
}

interface CanonicalStream {
  id: string;
  title?: string;
  url: string;
  quality?: string;
  source?: string;
  /** The declared source it came from (Core sets it). */
  sourceId?: string;
  subtitles?: { url: string; lang?: string; label?: string }[];
  behaviorHints?: { notWebReady?: boolean; proxyHeaders?: { request?: Record<string, string> } };
}

const manifest = {
  id: ADDON_ID,
  version: '0.1.0',
  name: ADDON_NAME,
  description: 'Streams from several sources in one addon. Choose sources, catalogs and quality on the settings page.',
  logo: LOGO || (PUBLIC_URL ? `${PUBLIC_URL}/logo.png` : ''),
  resources: ['catalog', 'stream'] as Array<string | { name: string; types: string[]; idPrefixes: string[] }>,
  types: ['movie', 'series'],
  catalogs: [
    { id: 'streamhub-any', type: 'movie', name: 'StreamHub Movies', extra: [{ name: 'search', isRequired: true }] },
    { id: 'streamhub-any', type: 'series', name: 'StreamHub Series', extra: [{ name: 'search', isRequired: true }] },
  ] as Array<{ id: string; type: string; name: string; extra?: Array<{ name: string; isRequired?: boolean; options?: string[] }> }>,
  // Stremio opens {addon}/configure for the gear button; the settings live in the URL.
  behaviorHints: { configurable: true, configurationRequired: false },
};

interface CoreCatalogs {
  catalogs?: Array<{ id: string; type: string; name: string; extra?: Array<{ name: string; isRequired?: boolean; options?: string[] }> }>;
  providers?: Array<{ id: string; name: string; module?: boolean; sources: Array<{ id: string; name: string; description?: string; anime?: boolean; languages?: string[]; kinds?: string[]; defaultOff?: boolean }> }>;
  metaIdPrefixes?: string[];
  streamIdPrefixes?: string[];
  /** POST /catalogs: each of the user's modules, its namespace and its error. */
  modules?: Array<{ url: string; ns?: string; error?: string }>;
}

const coreCatalogs = new Map<string, { at: number; data: CoreCatalogs }>();

/**
 * Provider catalogs, sources and id prefixes as Core lists them, with the user's own modules
 * when the configuration has some; cached for ten minutes per set of modules.
 */
async function loadCoreCatalogs(config?: AddonConfig): Promise<CoreCatalogs> {
  const modules = config?.modules?.length ? config.modules : undefined;
  const key = modules ? JSON.stringify(modules) : '';
  const hit = coreCatalogs.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;
  try {
    const res = modules
      ? await fetch(`${CORE_URL}/catalogs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modules }) })
      : await fetch(`${CORE_URL}/catalogs`);
    if (!res.ok) throw new Error(`Core /catalogs ${res.status}`);
    const data = (await res.json()) as CoreCatalogs;
    coreCatalogs.set(key, { at: Date.now(), data });
    if (coreCatalogs.size > 1000) coreCatalogs.delete(coreCatalogs.keys().next().value!);
    return data;
  } catch (err) {
    fastify.log.warn({ err }, 'core catalogs unavailable');
    return hit?.data ?? {};
  }
}

const withModules = (config: AddonConfig) => (config.modules?.length ? { modules: config.modules } : {});

async function buildManifest(config: AddonConfig) {
  const core = await loadCoreCatalogs(config);
  const metaPrefixes = core.metaIdPrefixes ?? [];
  const streamPrefixes = ['tt', ...(core.streamIdPrefixes ?? [])];
  const catalogs = [
    ...(core.catalogs ?? []).map((c) => ({ id: c.id, type: c.type, name: c.name, extra: c.extra ?? [] })),
    ...manifest.catalogs,
  ].filter((c) => !config.catalogs || config.catalogs.includes(c.id));
  const allSources = (core.providers ?? []).flatMap((p) => p.sources);
  // No `sources=`: Core asks the default set (every source not marked defaultOff).
  const picked = config.sources ? allSources.filter((x) => config.sources!.includes(x.id)) : allSources.filter((x) => !x.defaultOff);
  const customised = Boolean(config.sources || config.order || config.catalogs || config.qualityFilter.length || config.sort !== 'source');
  return {
    ...manifest,
    description: picked.length
      ? `Sources: ${picked.map((x) => x.name).join(', ')}.${customised ? '' : ' Choose sources, catalogs and quality on the settings page.'}`
      : manifest.description,
    catalogs,
    resources: [
      'catalog',
      ...(metaPrefixes.length ? [{ name: 'meta', types: ['movie', 'series'], idPrefixes: metaPrefixes }] : []),
      { name: 'stream', types: ['movie', 'series'], idPrefixes: [...new Set(streamPrefixes)] },
    ],
    idPrefixes: [...new Set([...streamPrefixes, ...metaPrefixes])],
  };
}

/** Registers a route both bare and under a /{config} prefix, handing the parsed config in. */
function route(path: string, handler: (request: any, reply: any, config: AddonConfig) => Promise<unknown>) {
  fastify.get(path, (request, reply) => handler(request, reply, parseConfig()));
  fastify.get(`/:config${path}`, async (request, reply) => {
    const segment = (request.params as { config: string }).config;
    if (!isConfigSegment(segment)) return reply.code(404).send({ err: 'not found' });
    const config = await resolveConfig(segment);
    if (!config) return reply.code(404).send({ err: 'configuration not found' });
    return handler(request, reply, config);
  });
}

route('/manifest.json', async (_request, _reply, config) => buildManifest(config));

async function configureState(config: AddonConfig): Promise<PageState> {
  const core = await loadCoreCatalogs(config);
  return {
    name: ADDON_NAME,
    version: manifest.version,
    logo: LOGO || undefined,
    providers: core.providers ?? [],
    catalogs: [...(core.catalogs ?? []), ...manifest.catalogs].map((c) => ({
      id: c.id,
      type: c.type,
      name: c.name,
      search: (c.extra ?? []).some((e) => e.name === 'search' && e.isRequired),
    })).filter((c, i, list) => list.findIndex((x) => x.id === c.id && x.type === c.type) === i),
    config,
    modules: (config.modules ?? []).map((m, i) => ({ ...m, ns: core.modules?.[i]?.ns, error: core.modules?.[i]?.error })),
  };
}

async function configurePage(_request: any, reply: any, config: AddonConfig) {
  const html = await renderConfigurePage(await configureState(config));
  return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(html);
}

// The page state as JSON, for the page under `vite dev` (npm run dev:web).
route('/configure.json', async (_request, _reply, config) => pageData(await configureState(config)));

// The settings page's built files (web/ -> dist/web), hashed names.
fastify.get('/ui/*', async (request, reply) => {
  const asset = await readWebAsset((request.params as { '*': string })['*']);
  if (!asset) return reply.code(404).send({ err: 'not found' });
  return reply.type(asset.type).header('Cache-Control', 'public, max-age=31536000, immutable').send(asset.body);
});

route('/configure', configurePage);

// Settings page: check a module address (through Core, which knows how to reach it safely).
fastify.post('/configure/check', async (request, reply) => {
  const body = (request.body ?? {}) as Partial<ModuleRef>;
  if (typeof body.url !== 'string' || body.url.length > 500 || (body.key !== undefined && typeof body.key !== 'string')) {
    return reply.code(400).send({ ok: false, error: 'bad request' });
  }
  const res = await fetch(`${CORE_URL}/modules/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: body.url, ...(body.key ? { key: body.key } : {}) }),
  });
  return reply.code(res.status).send(await res.json());
});

// Settings page: save the settings with the user's modules; the link becomes /c=<id>/manifest.json.
fastify.post('/configure/save', async (request, reply) => {
  const body = (request.body ?? {}) as { config?: unknown; modules?: unknown };
  const modules = Array.isArray(body.modules) ? body.modules : [];
  const valid = typeof body.config === 'string' && body.config.length <= 4000 && modules.length <= 5 &&
    modules.every((m) => m && typeof m.url === 'string' && m.url.length <= 500 && (m.key === undefined || (typeof m.key === 'string' && m.key.length <= 500)));
  if (!valid) return reply.code(400).send({ error: 'bad request' });
  const id = await saveConfig({ config: (body.config as string).replace(/(^|\|)c=[^|]*/g, ''), modules: modules as ModuleRef[] });
  return { id };
});
fastify.get('/', async (_request, reply) => reply.redirect('/configure'));

fastify.get('/stremio/configure', async (request, reply) => {
  const query = request.query as Record<string, string | undefined>;
  const debridProvider = (query.debridProvider ?? 'realdebrid').toLowerCase();
  const debridToken = query.debridToken ?? query.token;

  if (!debridToken) {
    reply.code(400);
    return {
      err: 'debridToken (or token) query parameter required',
      example: '/stremio/configure?debridProvider=realdebrid&debridToken=YOUR_TOKEN',
    };
  }

  const host = request.headers['x-forwarded-host'] ?? request.headers.host;
  const proto = (request.headers['x-forwarded-proto'] as string) ?? request.protocol ?? 'http';
  const baseHttp = `${proto}://${host}/manifest.json`;
  const withParams = `${baseHttp}?debridProvider=${encodeURIComponent(debridProvider)}&debridToken=${encodeURIComponent(debridToken)}`;
  const stremioLink = `stremio://${withParams.replace(/^https?:\/\//, '')}`;

  // For browsers: show a tiny HTML page with the clickable stremio:// link and the plain HTTP URL.
  const html = `
    <html><body style="font-family: sans-serif">
      <p>Click to install in Stremio:</p>
      <p><a href="${stremioLink}">${stremioLink}</a></p>
      <p>If the link does not open, copy this URL into Stremio add-on install:</p>
      <code>${withParams}</code>
    </body></html>
  `;

  reply.type('text/html').send(html);
});

/** Stremio puts extras in the path ("search=x&skip=20"); old clients send them as a query string. */
function parseExtra(segment?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!segment) return out;
  for (const pair of segment.split('&')) {
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    try {
      out[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
    } catch {
      /* skip a broken pair */
    }
  }
  return out;
}

interface CanonicalCard extends CanonicalItem {
  imdb?: string;
  background?: string;
  overview?: string;
  genres?: string[];
  releaseInfo?: string;
  runtime?: string;
  website?: string;
  videos?: Array<{ id: string; title?: string; season?: number; episode?: number; released?: string; overview?: string; thumbnail?: string }>;
}

function toMeta(item: CanonicalCard, type: string) {
  return {
    id: item.id,
    type: item.type ?? type,
    name: item.title,
    poster: item.poster,
    posterShape: 'poster',
    background: item.background,
    description: item.overview,
    genres: item.genres,
    releaseInfo: item.releaseInfo ?? (item.year ? String(item.year) : undefined),
    runtime: item.runtime,
    website: item.website,
    ...(item.imdb ? { imdb_id: item.imdb, links: [{ name: 'IMDb', category: 'imdb', url: `https://www.imdb.com/title/${item.imdb}/` }] } : {}),
    ...(item.videos ? { videos: item.videos } : {}),
  };
}

async function handleCatalog(type: string, id: string, extra: Record<string, string>, config: AddonConfig) {
  if (config.catalogs && !config.catalogs.includes(id)) return { metas: [] };
  if (id === 'streamhub-any') {
    if (!extra.search) return { metas: [] };
    const items = (await queryCoreItems({ query: extra.search, type, year: extra.year ? Number(extra.year) : undefined, sources: config.sources, ...withModules(config) })) as CanonicalCard[];
    // Only titles with an IMDb id: Stremio asks for streams by the meta id, and providers' own
    // ids (rezka page URLs, Kodik ids) resolve nowhere. Several providers may list the same title.
    const seen = new Set<string>();
    const metas = [];
    for (const item of items) {
      if (!item.imdb || !/^tt\d+$/.test(item.imdb) || seen.has(item.imdb)) continue;
      if (item.type && item.type !== type) continue;
      seen.add(item.imdb);
      metas.push({
        id: item.imdb,
        name: item.title,
        type: item.type ?? type,
        poster: item.poster,
        posterShape: 'poster',
        releaseInfo: item.year ? String(item.year) : undefined,
      });
    }
    return { metas };
  }
  const res = await fetch(`${CORE_URL}/catalog`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type,
      id,
      ...(extra.search ? { search: extra.search } : {}),
      ...(extra.genre ? { genre: extra.genre } : {}),
      ...(extra.skip && Number(extra.skip) > 0 ? { skip: Number(extra.skip) } : {}),
      ...withModules(config),
    }),
  });
  if (!res.ok) return { metas: [] };
  const data = (await res.json()) as { items?: CanonicalCard[] };
  return { metas: (data.items ?? []).map((item) => toMeta(item, type)), cacheMaxAge: 900 };
}

route('/catalog/:type/:id.json', async (request, _reply, config) => {
  const { type, id } = request.params as { type: string; id: string };
  return handleCatalog(type, id, request.query as Record<string, string>, config);
});

route('/catalog/:type/:id/:extra.json', async (request, _reply, config) => {
  const { type, id, extra } = request.params as { type: string; id: string; extra: string };
  return handleCatalog(type, id, { ...(request.query as Record<string, string>), ...parseExtra(extra) }, config);
});

route('/meta/:type/:id.json', async (request, _reply, config) => {
  const { type, id } = request.params as { type: string; id: string };
  const res = await fetch(`${CORE_URL}/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, id, ...withModules(config) }),
  });
  if (!res.ok) return { meta: null };
  const data = (await res.json()) as { meta?: CanonicalCard | null };
  return data.meta ? { meta: toMeta(data.meta, type), cacheMaxAge: 3600 } : { meta: null };
});

route('/stream/:type/:id.json', async (request, _reply, config) => {
  const { id, type } = request.params as { id: string; type: string };
  const query = request.query as Record<string, string | undefined>;
  const season = query.season ? Number(query.season) : undefined;
  const episode = query.episode ? Number(query.episode) : undefined;
  // Debrid: the config segment, or the older ?debridProvider=&debridToken= query.
  const debridToken = config.realdebrid ?? query.debridToken;
  const debridProvider = config.realdebrid ? 'realdebrid' : (query.debridProvider ?? 'none').toLowerCase();

  // Stremio passes series ids as `tt123:1:2`; the season/episode may also arrive as query params.
  const [baseId, idSeason, idEpisode] = id.split(':');
  const seasonNumber = season ?? (idSeason ? Number(idSeason) : undefined);
  const episodeNumber = episode ?? (idEpisode ? Number(idEpisode) : undefined);
  const imdb = baseId.startsWith('tt') ? baseId : undefined;
  // Anything else (animeon:…, kitsu:…) is a provider's own id; Core routes it by prefix.
  const streams = imdb
    ? await queryCoreStreams({ imdb, type, season: seasonNumber, episode: episodeNumber, sources: config.sources, ...withModules(config) })
    : await queryCoreStreams({ id, type, sources: config.sources, ...withModules(config) });
  const processed = await maybeDebridStreams(arrange(streams, config), debridProvider, debridToken, request.log);

  return {
    streams: processed.map((stream) => ({
      name: stream.source ?? 'StreamHub',
      url: stream.url,
      // Stremio shows `description` in place of `title`, so the voice and the quality share it.
      description: describe(stream),
      subtitles: stream.subtitles,
      behaviorHints: stream.behaviorHints,
    })),
  };
});

function describe(stream: CanonicalStream): string | undefined {
  const title = (stream.title ?? '').trim();
  const quality = (stream.quality ?? '').trim();
  if (!title) return quality || undefined;
  if (!quality || title.toLowerCase().includes(quality.toLowerCase())) return title;
  return `${title}\n${quality}`;
}

/**
 * The user's quality filter and order: by quality, or by the source priority (`order=`, through
 * each stream's sourceId); within that the order stays as Core returned it.
 */
function arrange(streams: CanonicalStream[], config: AddonConfig): CanonicalStream[] {
  const rows = streams
    .map((stream, index) => ({ stream, index, group: qualityGroup(stream.quality, stream.title), rank: sourceRank(config.order, stream.sourceId) }))
    .filter((row) => !config.qualityFilter.includes(row.group));
  if (config.sort === 'quality') rows.sort((a, b) => qualityRank(a.group) - qualityRank(b.group) || a.index - b.index);
  else if (config.order?.length) rows.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return rows.map((row) => row.stream);
}

async function queryCoreItems(payload: { query?: string; imdb?: string; imdbId?: string; type?: string; season?: number; episode?: number; year?: number; sources?: string[]; modules?: ModuleRef[] }) {
  const response = await fetch(`${CORE_URL}/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Core responded with ${response.status}`);
  }
  const data = (await response.json()) as { items?: CanonicalItem[] };
  return data.items ?? [];
}

async function queryCoreStreams(payload: { query?: string; imdb?: string; imdbId?: string; id?: string; type?: string; season?: number; episode?: number; year?: number; sources?: string[]; modules?: ModuleRef[] }) {
  const response = await fetch(`${CORE_URL}/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Core responded with ${response.status}`);
  }
  const data = (await response.json()) as { streams?: CanonicalStream[] };
  return data.streams ?? [];
}

async function maybeDebridStreams(streams: CanonicalStream[], provider: string, token: string | undefined, log: any) {
  if (!token || provider === 'none') return streams;
  if (provider !== 'realdebrid') return streams;

  const out: CanonicalStream[] = [];
  for (const stream of streams) {
    if (!stream.url?.startsWith('magnet:')) {
      out.push(stream);
      continue;
    }

    try {
      const debrided = await debridMagnetRealDebrid(stream.url, token);
      if (debrided) {
        out.push({
          ...stream,
          url: debrided,
          source: `${stream.source ?? 'StreamHub'} (RD)`,
        });
        continue;
      }
    } catch (err) {
      log.warn({ err }, 'debrid failed');
    }
    out.push(stream);
  }
  return out;
}

async function debridMagnetRealDebrid(magnet: string, token: string): Promise<string | undefined> {
  // 1) Add magnet, get torrent id
  const addRes = await fetch('https://api.real-debrid.com/rest/1.0/torrents/addMagnet', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ magnet }),
  });
  if (!addRes.ok) throw new Error(`RD addMagnet ${addRes.status}`);
  const { id } = (await addRes.json()) as { id: string };

  // 2) Fetch files to pick the largest video
  const info = await rdInfo(id, token);
  const videoFiles = info.files.filter((f) => f.path.match(/\.(mp4|mkv|avi|mov|m4v)$/i));
  if (!videoFiles.length) throw new Error('RD no video files');
  const target = videoFiles.sort((a, b) => b.bytes - a.bytes)[0];

  // 3) Select file
  await fetch(`https://api.real-debrid.com/rest/1.0/torrents/selectFiles/${id}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ files: String(target.id) }),
  });

  // 4) Refresh info to get generated links
  const infoAfter = await rdInfo(id, token);
  const link = infoAfter.links?.[0];
  if (!link) throw new Error('RD no generated link');

  // 5) Unrestrict to direct URL
  const unRes = await fetch('https://api.real-debrid.com/rest/1.0/unrestrict/link', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ link }),
  });
  if (!unRes.ok) throw new Error(`RD unrestrict ${unRes.status}`);
  const un = (await unRes.json()) as { download?: string };
  return un.download;
}

async function rdInfo(id: string, token: string) {
  const res = await fetch(`https://api.real-debrid.com/rest/1.0/torrents/info/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`RD info ${res.status}`);
  return (await res.json()) as { files: { id: number; path: string; bytes: number }[]; links?: string[] };
}

fastify.get('/logo.png', async (_request, reply) => {
  const asset = await readWebAsset('logo.png');
  if (!asset) return reply.code(404).send({ err: 'not found' });
  return reply.type(asset.type).header('Cache-Control', 'public, max-age=86400').send(asset.body);
});

fastify.get('/health', async () => ({ status: 'ok' }));

fastify.listen({ port: PORT, host: '0.0.0.0' })
  .catch((err) => {
    fastify.log.error(err, 'Failed to start stremio adapter');
    process.exit(1);
  });
