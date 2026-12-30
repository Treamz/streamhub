import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { CallError, MAX_MODULES, callTarget, moduleTarget, moduleTargets, nsId, parseBuiltin, splitNs, type ModuleRef, type Target } from './modules.js';

interface QueryRequest {
  query?: string;
  imdb?: string;
  imdbId?: string;
  imdbid?: string; // allow camel or lower
  type?: 'movie' | 'series' | 'any';
  year?: number;
  season?: number;
  episode?: number;
  limit?: number;
  /** A provider's own id (e.g. `animeon:1525:3`), routed to the provider that declared its prefix. */
  id?: string;
  /** Source ids to use (as providers declare them in /catalogs); unset = every provider. */
  sources?: string[];
  /** The user's own modules (settings page), asked besides the built-in providers. */
  modules?: ModuleRef[];
}

interface Stream {
  id: string;
  title?: string;
  url: string;
  quality?: string;
  source?: string;
  /** The declared source this stream came from (set by Core, see tagSources). */
  sourceId?: string;
  subtitles?: { url: string; lang?: string; label?: string }[];
  behaviorHints?: {
    notWebReady?: boolean;
    bingeGroup?: string;
    proxyHeaders?: { request?: Record<string, string> };
  };
}

interface Item {
  id: string;
  title: string;
  type: 'movie' | 'series';
  year?: number;
  imdb?: string;
  overview?: string;
  poster?: string;
  streams?: Stream[];
}

interface ProviderResponse {
  items?: Item[];
  streams?: Stream[];
}

const PORT = Number(process.env.PORT ?? 8080);
// `url` or `url#key` (a module on another server with its PROVIDER_KEY), comma-separated.
const BUILTIN: Target[] = (process.env.PROVIDERS ?? 'http://sample-provider:4000/query,http://rezka-provider:4100/query,http://kodik-provider:4400/query,http://miruro-provider:4700/query,http://lampa-ua-provider:4900/query')
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean)
  .map(parseBuiltin);

const modulesSchema = {
  type: 'array',
  maxItems: MAX_MODULES,
  items: { type: 'object', required: ['url'], properties: { url: { type: 'string', maxLength: 500 }, key: { type: 'string', maxLength: 500 } }, additionalProperties: false },
} as const;

const fastify = Fastify({ logger: true });

await fastify.register(swagger, {
  openapi: {
    info: {
      title: 'StreamHub Core API',
      version: '0.1.0',
      description: 'Canonical /query endpoint used by adapters and providers',
    },
  },
});

await fastify.register(swaggerUi, {
  routePrefix: '/docs',
  uiConfig: {
    docExpansion: 'list',
    deepLinking: false,
  },
});

fastify.get('/health', async () => ({ status: 'ok' }));

fastify.post<{ Body: QueryRequest }>('/query', {
  schema: {
    summary: 'Canonical query',
    body: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        imdb: { type: 'string' },
        imdbId: { type: 'string' },
        imdbid: { type: 'string' },
        type: { type: 'string', enum: ['movie', 'series', 'any'] },
        year: { type: 'integer' },
        season: { type: 'integer' },
        episode: { type: 'integer' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        id: { type: 'string' },
        sources: { type: 'array', items: { type: 'string' } },
        modules: modulesSchema,
      },
      additionalProperties: false,
    },
    response: {
      200: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                type: { type: 'string' },
                year: { type: 'integer' },
                imdb: { type: 'string' },
                overview: { type: 'string' },
                poster: { type: 'string' },
              },
            },
          },
          streams: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                url: { type: 'string' },
                quality: { type: 'string' },
                source: { type: 'string' },
                sourceId: { type: 'string' },
                subtitles: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { url: { type: 'string' }, lang: { type: 'string' }, label: { type: 'string' } },
                  },
                },
                // Players need these (e.g. Ashdi wants its Referer), so the schema must not strip them.
                behaviorHints: { type: 'object', additionalProperties: true },
              },
            },
          },
          providerErrors: {
            type: 'object',
            additionalProperties: { type: 'string' },
          },
        },
      },
      400: { type: 'object', properties: { error: { type: 'string' } } },
      502: { type: 'object', properties: { error: { type: 'string' } } },
    },
  },
}, async (request, reply) => {
  const payload = request.body ?? {};
  const imdbNormalized = payload.imdb ?? payload.imdbId ?? payload.imdbid;

  if (!payload.query && !imdbNormalized && !payload.id) {
    reply.code(400);
    return { error: 'Provide at least query, imdb/imdbId or id' };
  }

  const normalizedPayload: QueryRequest = {
    ...payload,
    imdb: imdbNormalized,
  };
  // Some Stremio metadata numbers a long anime straight through (S1E60). Providers find
  // episodes by season, so turn it into the season and episode Cinemeta lists (S3E12).
  if (imdbNormalized && payload.season === 1 && payload.episode && payload.type !== 'movie') {
    const mapped = await seasonEpisodeFromAbsolute(imdbNormalized, payload.episode).catch(() => null);
    if (mapped) {
      request.log.info({ imdb: imdbNormalized, from: `1:${payload.episode}`, to: `${mapped.season}:${mapped.episode}` }, 'absolute episode mapped');
      normalizedPayload.season = mapped.season;
      normalizedPayload.episode = mapped.episode;
    }
  }

  const { modules, ...forward } = normalizedPayload;
  const userTargets = moduleTargets(modules);
  // A provider-native id only goes to the providers that declared its prefix.
  let targets: Target[] = payload.id && !imdbNormalized && !payload.query
    ? await providersFor('stream', payload.id, modules)
    : [...BUILTIN, ...userTargets];
  // A source list keeps the providers that declared one of those sources and gives each its own
  // part (a module's sources are namespaced on the way out and unwrapped here). Without a list,
  // the default set: sources marked `defaultOff` are left out, and a provider whose sources are
  // all off by default is not asked.
  const sourcesFor = new Map<string, string[]>();
  {
    const caps = await registryFor(modules);
    targets = targets.filter((t) => {
      const p = caps.find((c) => c.endpoint === t.endpoint);
      const declared = p?.sources ?? [];
      if (!payload.sources) {
        if (!declared.length) return true;
        const on = declared.filter((x) => !x.defaultOff);
        if (on.length && on.length < declared.length) sourcesFor.set(t.endpoint, on.map((x) => splitNs(x.id)[1]));
        return on.length > 0;
      }
      // A module that declares no sources has nothing to switch off: it is always asked.
      if (t.ns && !declared.length) return true;
      const own = declared.filter((x) => payload.sources!.includes(x.id)).map((x) => splitNs(x.id)[1]);
      if (own.length) sourcesFor.set(t.endpoint, own);
      return own.length > 0;
    });
  }

  // The same title is asked again and again (opening it, the next episode). The merged answer is
  // reused for a few minutes; a provider that was slow lands in the cache for the next request.
  const cacheKey = streamCacheKey(forward, targets.map((t) => t.endpoint));
  const cached = streamCache.get(cacheKey);
  if (cached && Date.now() - cached.at < STREAM_CACHE_MS) return cached.value;

  // Sources declared by each target, to tag its streams with the source they came from (cached).
  const capsJob = registryFor(modules).catch(() => [] as ProviderCapabilities[]);
  const calls = targets.map((target) => {
    const endpoint = target.endpoint;
    const body = sourcesFor.has(endpoint) ? { ...forward, sources: sourcesFor.get(endpoint) } : forward;
    return callTarget<ProviderResponse>(target, '/query', body).then(
      (data) => ({ endpoint, data }),
      (error: Error) => {
        const message = error.name === 'TimeoutError' || error.name === 'AbortError' ? 'Timed out after 30s' : error.message;
        request.log.error({ err: error, endpoint }, 'Provider call failed');
        return { endpoint, error: message };
      },
    );
  });

  // Answer with whoever responded within the budget. The rest are remembered for the next request,
  // so a slow provider (VidUp resolves in ~20s) delays the list once, not every time.
  const answered = new Set<Promise<ProviderResult>>();
  for (const c of calls) c.then(() => answered.add(c));
  await Promise.race([Promise.all(calls), delay(EARLY_MS)]);

  const caps = await capsJob;
  const early = await Promise.all(calls.filter((c) => answered.has(c)));
  const value = mergeResults(early, caps);
  streamCache.set(cacheKey, { at: Date.now(), value });
  if (streamCache.size > 2000) streamCache.delete(streamCache.keys().next().value!);

  // Providers still working: folded in when they finish, served on the next request for this title.
  const pending = calls.filter((c) => !answered.has(c));
  if (pending.length) Promise.all(pending).then((late) => {
    const entry = streamCache.get(cacheKey);
    if (entry) streamCache.set(cacheKey, { at: entry.at, value: mergeResults([...early, ...late], caps) });
  }).catch(() => {});

  return value;
});

type ProviderResult = { endpoint: string; data?: ProviderResponse; error?: string };

const STREAM_CACHE_MS = Number(process.env.STREAM_CACHE_MS ?? 10 * 60_000);
const EARLY_MS = Number(process.env.EARLY_RESPONSE_MS ?? 8000);
const streamCache = new Map<string, { at: number; value: ProviderResponse & { providerErrors?: Record<string, string> } }>();

function streamCacheKey(body: QueryRequest, endpoints: string[]): string {
  const sources = [...(body.sources ?? [])].sort().join(',');
  return [body.imdb ?? body.id ?? body.query, body.type, body.season, body.episode, sources, endpoints.sort().join(',')].join('|');
}

const delay = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

function mergeResults(results: ProviderResult[], caps: ProviderCapabilities[]): ProviderResponse & { providerErrors?: Record<string, string> } {
  const items: Item[] = [];
  const streams: Stream[] = [];
  const errors: Record<string, string> = {};
  for (const result of results) {
    if (result.data) {
      items.push(...(result.data.items ?? []));
      streams.push(...tagSources(result.data.streams ?? [], caps.find((c) => c.endpoint === result.endpoint)));
    }
    if (result.error) errors[result.endpoint] = result.error;
  }
  return { items, streams, providerErrors: Object.keys(errors).length ? errors : undefined };
}

/**
 * `sourceId` on each stream: the provider's only source; with several, the one whose name or id
 * is the stream's `source` (or its first " · " part), case-insensitive, or a `sourceId` the
 * provider set itself among its declared ones; otherwise unset. Module ids come namespaced.
 */
function tagSources(list: Stream[], caps?: ProviderCapabilities): Stream[] {
  const declared = caps?.sources ?? [];
  if (!declared.length) return list.map(({ sourceId: _drop, ...s }) => s);
  const raw = (id: string) => splitNs(id)[1];
  const byKey = new Map<string, string>();
  for (const d of declared) {
    byKey.set(raw(d.id).toLowerCase(), d.id);
    byKey.set(String(d.name).trim().toLowerCase(), d.id);
  }
  return list.map((stream) => {
    let id: string | undefined;
    if (declared.length === 1) id = declared[0].id;
    else {
      const own = typeof stream.sourceId === 'string' ? declared.find((d) => raw(d.id) === stream.sourceId) : undefined;
      const name = String(stream.source ?? '').trim().toLowerCase();
      id = own?.id ?? byKey.get(name) ?? byKey.get(name.split(' · ')[0].trim());
    }
    const { sourceId: _given, ...rest } = stream;
    return id ? { ...rest, sourceId: id } : rest;
  });
}

/* ---------- Absolute episode numbers ---------- */

const CINEMETA_URL = (process.env.CINEMETA_URL ?? 'https://v3-cinemeta.strem.io').replace(/\/+$/, '');
const seasonCache = new Map<string, { at: number; counts: Array<[number, number]> }>();

/** Episode counts per regular season (season 0, the specials, left out), cached for 12 h. */
async function seasonCounts(imdb: string): Promise<Array<[number, number]>> {
  const hit = seasonCache.get(imdb);
  if (hit && Date.now() - hit.at < 12 * 3600_000) return hit.counts;
  const data = await fetchJson<{ meta?: { videos?: Array<{ season?: number; episode?: number }> } }>(
    `${CINEMETA_URL}/meta/series/${imdb}.json`, {}, 4000,
  );
  const bySeason = new Map<number, number>();
  for (const v of data.meta?.videos ?? []) {
    if (!v.season || !v.episode) continue;
    bySeason.set(v.season, Math.max(bySeason.get(v.season) ?? 0, v.episode));
  }
  const counts = [...bySeason.entries()].sort((a, b) => a[0] - b[0]);
  seasonCache.set(imdb, { at: Date.now(), counts });
  if (seasonCache.size > 5000) seasonCache.delete(seasonCache.keys().next().value!);
  return counts;
}

/** S1E{n} past the end of season 1 → the season and episode it falls on; null when it is not that case. */
async function seasonEpisodeFromAbsolute(imdb: string, absolute: number): Promise<{ season: number; episode: number } | null> {
  const counts = await seasonCounts(imdb);
  if (counts.length < 2 || counts[0][0] !== 1 || absolute <= counts[0][1]) return null;
  let left = absolute;
  for (const [season, count] of counts) {
    if (left <= count) return { season, episode: left };
    left -= count;
  }
  return null;
}

/* ---------- Catalogs and metadata ----------
 * A provider may describe what it can list: `GET {base}/catalogs` →
 *   { catalogs: CatalogDef[], meta?: { idPrefixes }, stream?: { idPrefixes } }
 * and then answer `POST {base}/catalog` and `POST {base}/meta`. {base} is its
 * /query URL without `/query`. Providers without these routes are skipped.
 */

interface CatalogExtra {
  name: string;
  isRequired?: boolean;
  options?: string[];
}

interface CatalogDef {
  id: string;
  type: 'movie' | 'series';
  name: string;
  extra?: CatalogExtra[];
}

interface SourceDef {
  id: string;
  name: string;
  description?: string;
  anime?: boolean;
  /** ISO 639-1 codes of the audio/subtitle languages it serves ("uk", "en", …). */
  languages?: string[];
  kinds?: Array<'movie' | 'series' | 'anime'>;
  /** Not asked unless the user turns it on (a request without `sources` leaves it out). */
  defaultOff?: boolean;
}

const KINDS = ['movie', 'series', 'anime'] as const;

/** A declared source as Core passes it on: known fields only, languages and kinds checked. */
function cleanSource(x: SourceDef, ns: string | undefined): SourceDef {
  const languages = Array.isArray(x.languages)
    ? [...new Set(x.languages.map((l) => String(l).trim().toLowerCase()).filter((l) => /^[a-z]{2}$/.test(l)))].slice(0, 10)
    : [];
  const kinds = Array.isArray(x.kinds) ? KINDS.filter((k) => x.kinds!.includes(k)) : [];
  return {
    id: nsId(ns, String(x.id)),
    name: String(x.name ?? x.id),
    ...(x.description ? { description: String(x.description) } : {}),
    ...(x.anime ? { anime: true } : {}),
    ...(languages.length ? { languages } : {}),
    ...(kinds.length ? { kinds } : {}),
    ...(x.defaultOff ? { defaultOff: true } : {}),
  };
}

interface ProviderCapabilities extends Target {
  provider: { id: string; name: string };
  catalogs: CatalogDef[];
  meta: string[];
  stream: string[];
  sources: SourceDef[];
}

const REGISTRY_TTL_MS = 10 * 60 * 1000;
let registry: { at: number; ok: boolean; list: ProviderCapabilities[] } | null = null;
let registryJob: Promise<ProviderCapabilities[]> | null = null;

async function fetchJson<T>(url: string, init: { method?: string; body?: unknown } = {}, timeoutMs = 8000): Promise<T> {
  return callTarget<T>({ endpoint: url, base: url }, '', init.body, timeoutMs);
}

type RawCaps = {
  catalogs?: CatalogDef[];
  meta?: { idPrefixes?: string[] };
  stream?: { idPrefixes?: string[] };
  provider?: { id: string; name: string };
  sources?: SourceDef[];
};

/** A provider's /catalogs; a user module's catalog and source ids come back namespaced. */
async function capsOf(target: Target): Promise<ProviderCapabilities> {
  const caps = await callTarget<RawCaps>(target, '/catalogs', undefined, 4000);
  const fallbackId = target.ns ?? new URL(target.base).hostname.replace(/-provider$/, '');
  const ns = target.ns;
  return {
    ...target,
    provider: ns
      ? { id: ns, name: String(caps.provider?.name ?? new URL(target.base).host).slice(0, 60) }
      : caps.provider ?? { id: fallbackId, name: fallbackId },
    // A user module may declare up to 50 sources; built-in providers (CloudStream's plugins) any number.
    sources: (ns ? (caps.sources ?? []).slice(0, 50) : caps.sources ?? []).filter((x) => x && x.id).map((x) => cleanSource(x, ns)),
    catalogs: (caps.catalogs ?? []).slice(0, 50).filter((c) => c.type === 'movie' || c.type === 'series').map((c) => ({ ...c, id: nsId(ns, c.id) })),
    meta: caps.meta?.idPrefixes ?? [],
    stream: caps.stream?.idPrefixes ?? [],
  };
}

const moduleCache = new Map<string, { at: number; ttl: number; caps: ProviderCapabilities | null; error?: string }>();

/** A user module's capabilities, cached 10 min (a failure 1 min); null when it has no /catalogs. */
async function moduleCaps(target: Target): Promise<{ caps: ProviderCapabilities | null; error?: string }> {
  const key = `${target.base}|${target.key ?? ''}`;
  const hit = moduleCache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit;
  let entry: { at: number; ttl: number; caps: ProviderCapabilities | null; error?: string };
  try {
    entry = { at: Date.now(), ttl: REGISTRY_TTL_MS, caps: await capsOf(target) };
  } catch (err) {
    const status = (err as CallError).status;
    entry = status === 404
      ? { at: Date.now(), ttl: REGISTRY_TTL_MS, caps: null }
      : { at: Date.now(), ttl: 60_000, caps: null, error: (err as Error).message };
  }
  moduleCache.set(key, entry);
  if (moduleCache.size > 2000) moduleCache.delete(moduleCache.keys().next().value!);
  return entry;
}

/** Built-in providers plus the user's modules. */
async function registryFor(modules?: ModuleRef[]): Promise<ProviderCapabilities[]> {
  const builtin = await loadRegistry();
  const extra = await Promise.all(moduleTargets(modules).map(moduleCaps));
  return [...builtin, ...extra.map((x) => x.caps).filter((c): c is ProviderCapabilities => !!c)];
}

async function loadRegistry(): Promise<ProviderCapabilities[]> {
  const fresh = registry && Date.now() - registry.at < (registry.ok ? REGISTRY_TTL_MS : 60_000);
  if (fresh) return registry!.list;
  if (registryJob) return registryJob;
  registryJob = (async () => {
    let ok = true;
    const rows = await Promise.all(BUILTIN.map(async (target) => {
      try {
        return await capsOf(target);
      } catch (err) {
        // 404: the provider has no catalogs, which is fine. Anything else: retry sooner.
        if ((err as { status?: number }).status !== 404) ok = false;
        return null;
      }
    }));
    const list = rows.filter((r): r is ProviderCapabilities => !!r);
    registry = { at: Date.now(), ok, list };
    return list;
  })().finally(() => {
    registryJob = null;
  });
  return registryJob;
}

async function providersFor(kind: 'meta' | 'stream', id: string, modules?: ModuleRef[]): Promise<ProviderCapabilities[]> {
  const list = await registryFor(modules);
  return list.filter((p) => p[kind].some((prefix) => id.startsWith(prefix)));
}

const looseObject = { type: 'object', additionalProperties: true } as const;

function catalogsAnswer(list: ProviderCapabilities[]) {
  const seen = new Set<string>();
  const catalogs: Array<CatalogDef & { provider: string }> = [];
  for (const p of list) {
    for (const c of p.catalogs) {
      const key = `${c.type}:${c.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      catalogs.push({ ...c, provider: p.ns ?? p.base });
    }
  }
  const uniq = (xs: string[]) => [...new Set(xs)];
  return {
    catalogs,
    // What a configuration page can offer: each provider with the sources it can switch.
    providers: list.map((p) => ({ id: p.provider.id, name: p.provider.name, sources: p.sources, ...(p.ns ? { module: true } : {}) })),
    metaIdPrefixes: uniq(list.flatMap((p) => p.meta)),
    streamIdPrefixes: uniq(list.flatMap((p) => p.stream)),
  };
}

const catalogsResponse = {
  200: {
    type: 'object',
    properties: {
      catalogs: { type: 'array', items: looseObject },
      metaIdPrefixes: { type: 'array', items: { type: 'string' } },
      providers: { type: 'array', items: looseObject },
      streamIdPrefixes: { type: 'array', items: { type: 'string' } },
      modules: { type: 'array', items: looseObject },
    },
  },
};

fastify.get('/catalogs', {
  schema: { summary: 'Catalogs every provider offers, plus the id prefixes they resolve', response: catalogsResponse },
}, async () => catalogsAnswer(await loadRegistry()));

fastify.post<{ Body: { modules?: ModuleRef[] } }>('/catalogs', {
  schema: {
    summary: 'The same, with the user\'s own modules added (their ids namespaced)',
    body: { type: 'object', properties: { modules: modulesSchema }, additionalProperties: false },
    response: catalogsResponse,
  },
}, async (request) => {
  const refs = (request.body?.modules ?? []).slice(0, MAX_MODULES);
  const answer = catalogsAnswer(await registryFor(refs));
  // Each module as given: its namespace, and why it is not working, if it is not.
  const modules = await Promise.all(refs.map(async (ref) => {
    try {
      const t = moduleTarget(ref);
      return { url: ref.url, ns: t.ns, error: (await moduleCaps(t)).error };
    } catch (err) {
      return { url: ref.url, error: (err as Error).message };
    }
  }));
  return { ...answer, modules };
});

// The settings page checks a module before adding it: its name, sources and catalogs, or why not.
fastify.post<{ Body: ModuleRef }>('/modules/check', {
  schema: {
    summary: 'Check a user module address',
    body: { type: 'object', required: ['url'], properties: { url: { type: 'string', maxLength: 500 }, key: { type: 'string', maxLength: 500 } }, additionalProperties: false },
  },
}, async (request, reply) => {
  let target: Target;
  try {
    target = moduleTarget(request.body);
  } catch (err) {
    reply.code(400);
    return { ok: false, error: (err as Error).message };
  }
  try {
    const caps = await capsOf(target);
    moduleCache.set(`${target.base}|${target.key ?? ''}`, { at: Date.now(), ttl: REGISTRY_TTL_MS, caps });
    return { ok: true, url: target.base, ns: target.ns, ...catalogsAnswer([caps]) };
  } catch (err) {
    const status = (err as CallError).status;
    if (status === 404) {
      // No /catalogs: still usable for streams if /query answers.
      try {
        await callTarget(target, '/query', { query: 'test', type: 'any', limit: 1 });
        return { ok: true, url: target.base, ns: target.ns, ...catalogsAnswer([{ ...target, provider: { id: target.ns!, name: new URL(target.base).host }, catalogs: [], sources: [], meta: [], stream: [] }]) };
      } catch (err2) {
        reply.code(400);
        return { ok: false, error: (err2 as Error).message };
      }
    }
    reply.code(400);
    return { ok: false, error: status === 401 || status === 403 ? 'wrong or missing key' : (err as Error).message };
  }
});

interface CatalogRequest {
  type: 'movie' | 'series';
  id: string;
  search?: string;
  genre?: string;
  skip?: number;
  modules?: ModuleRef[];
}

fastify.post<{ Body: CatalogRequest }>('/catalog', {
  schema: {
    summary: 'One page of a provider catalog',
    body: {
      type: 'object',
      required: ['type', 'id'],
      properties: {
        type: { type: 'string', enum: ['movie', 'series'] },
        id: { type: 'string' },
        search: { type: 'string' },
        genre: { type: 'string' },
        skip: { type: 'integer', minimum: 0 },
        modules: modulesSchema,
      },
      additionalProperties: false,
    },
    response: { 200: { type: 'object', properties: { items: { type: 'array', items: looseObject } } } },
  },
}, async (request, reply) => {
  const { type, id, modules, ...rest } = request.body;
  const owner = (await registryFor(splitNs(id)[0] ? modules : undefined)).find((p) => p.catalogs.some((c) => c.id === id && c.type === type));
  if (!owner) {
    reply.code(404);
    return { items: [] };
  }
  try {
    // A module gets its own catalog id back, without the namespace.
    const data = await callTarget<{ items?: unknown[] }>(owner, '/catalog', { ...rest, type, id: splitNs(id)[1] });
    return { items: data.items ?? [] };
  } catch (err) {
    request.log.error({ err, provider: owner.base }, 'catalog failed');
    reply.code(502);
    return { items: [] };
  }
});

fastify.post<{ Body: { type?: string; id: string; modules?: ModuleRef[] } }>('/meta', {
  schema: {
    summary: 'Full card (description, episodes) for a provider-native id',
    body: {
      type: 'object',
      required: ['id'],
      properties: { type: { type: 'string' }, id: { type: 'string' }, modules: modulesSchema },
      additionalProperties: false,
    },
    response: { 200: { type: 'object', properties: { meta: { ...looseObject, nullable: true } } } },
  },
}, async (request) => {
  const { modules, ...body } = request.body;
  for (const p of await providersFor('meta', body.id, modules)) {
    try {
      const data = await callTarget<{ meta?: unknown }>(p, '/meta', body);
      if (data.meta) return { meta: data.meta };
    } catch (err) {
      request.log.warn({ err, provider: p.base }, 'meta failed');
    }
  }
  return { meta: null };
});

fastify.listen({ port: PORT, host: '0.0.0.0' })
  .catch((err) => {
    fastify.log.error(err, 'Failed to start server');
    process.exit(1);
  });
