import fetch, { type Response } from 'node-fetch';
import { collectLinks, parsePage, pickTitle, searchFilters, slugFor, type MediaLink } from './page-helpers.js';
import { rankCandidates, type ImdbMeta } from './imdb-score.js';
import { lookupTitles, resolveImdb } from './imdb-lookup.js';

const BASE_URL = (process.env.MIRURO_BASE_URL ?? 'https://miruro.cx').replace(/\/+$/, '');
const USER_AGENT =
  process.env.MIRURO_USER_AGENT ??
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const CACHE_TTL_MS = Number(process.env.MIRURO_CACHE_TTL_MS ?? 120000);
const SEARCH_TTL_MS = Number(process.env.MIRURO_SEARCH_TTL_MS ?? 600000);

interface CacheEntry {
  expires: number;
  value: Promise<unknown>;
}

const cache = new Map<string, CacheEntry>();
const cookies = new Map<string, string>();
let warmedAt = 0;
let warming: Promise<void> | null = null;
function browserHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: BASE_URL + '/',
    ...extra,
  };
  const jar = [...cookies.entries()].map(([k, v]) => k + '=' + v).join('; ');
  if (jar) headers.Cookie = jar;
  return headers;
}

function rememberCookies(res: Response) {
  const raw = res.headers as unknown as { raw?: () => Record<string, string[]> };
  for (const line of raw.raw?.()['set-cookie'] ?? []) {
    const pair = line.split(';')[0];
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

/** Visits the home page so Cloudflare hands out its clearance cookie. */
async function warmBrowserSession(): Promise<void> {
  if (warming) return warming;
  if (Date.now() - warmedAt < 300000) return;

  warming = (async () => {
    try {
      const res = await fetch(BASE_URL + '/', { headers: browserHeaders(), redirect: 'follow' });
      rememberCookies(res);
      await res.text();
      warmedAt = Date.now();
    } finally {
      warming = null;
    }
  })();

  return warming;
}

async function fetchPage(path: string): Promise<string> {
  const url = path.startsWith('http') ? path : BASE_URL + path;
  let res = await fetch(url, { headers: browserHeaders(), redirect: 'follow' });
  rememberCookies(res);

  if (res.status === 403 || res.status === 503) {
    cookies.clear();
    await warmBrowserSession();
    res = await fetch(url, { headers: browserHeaders(), redirect: 'follow' });
    rememberCookies(res);
  }

  if (!res.ok) throw new Error('miruro ' + path + ' responded with ' + res.status);
  return res.text();
}

function cachedGet(path: string, ttlMs = CACHE_TTL_MS): Promise<string> {
  const key = ttlMs + ':' + path;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expires > now) return hit.value as Promise<string>;

  const value = fetchPage(path);
  cache.set(key, { expires: now + ttlMs, value });
  value.catch(() => cache.delete(key));
  return value;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function matchScore(link: MediaLink, query: string): number {
  const needle = normalize(query);
  const title = normalize(link.title);
  const alias = normalize(link.slug.replace(/-/g, ' '));
  if (!needle) return 0;
  if (title === needle || alias === needle) return 100;
  if (title.startsWith(needle) || alias.startsWith(needle)) return 90;

  const tokens = needle.split(' ').filter(Boolean);
  const matched = tokens.filter((token) => title.includes(token) || alias.includes(token)).length;
  if (!matched) return 0;

  let score = Math.round((matched / tokens.length) * 70);
  if (link.episodeCount) score += 1;
  return score;
}

export function baseUrl(): string {
  return BASE_URL;
}

export function displayTitle(link: MediaLink): string {
  return pickTitle(link.title) ?? link.title;
}

export async function imdbMeta(imdb: string): Promise<ImdbMeta | null> {
  if (!/^tt\d+$/.test(imdb)) return null;
  const key = 'imdb:' + imdb;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return (await hit.value) as ImdbMeta | null;

  const value = (async () => {
    for (const type of ['series', 'movie'] as const) {
      try {
        const res = await fetch('https://v3-cinemeta.strem.io/meta/' + type + '/' + imdb + '.json', {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        });
        if (!res.ok) continue;
        const data = (await res.json()) as { meta?: { name?: string; releaseInfo?: string; year?: string } };
        const meta = data.meta;
        if (!meta?.name) continue;
        const yearText = meta.releaseInfo ?? meta.year ?? '';
        const year = Number((yearText.match(/(?:19|20)\d{2}/) ?? [])[0]);
        return { title: meta.name, year: Number.isFinite(year) ? year : undefined, type };
      } catch {
        continue;
      }
    }
    return null;
  })();

  cache.set(key, { expires: Date.now() + 86400000, value });
  return value;
}

export async function imdbTitle(imdb: string): Promise<string | null> {
  const meta = await imdbMeta(imdb);
  return meta?.title ?? null;
}

export async function searchItems(query: string, limit = 10): Promise<MediaLink[]> {
  if (!query) return [];
  const html = await cachedGet('/search?q=' + encodeURIComponent(query), SEARCH_TTL_MS);
  const data = parsePage(html);
  const filters = searchFilters(data.server);
  const serverQuery = typeof filters?.q === 'string' ? filters.q : query;

  const scored = data.links.map((link) => {
    let score = matchScore(link, query);
    if (score > 0 && serverQuery && normalize(serverQuery) === normalize(query)) score += 5;
    return { link, score };
  });
  scored.sort((a, b) => b.score - a.score || (b.link.episodeCount ?? 0) - (a.link.episodeCount ?? 0));

  const picked = scored
    .filter((row) => row.score > 0)
    .slice(0, Math.max(1, limit))
    .map((row) => row.link);

  return withImdbIds(picked);
}

/** Fills missing IMDb ids so adapters that key on IMDb (Lampa) still work. */
export async function withImdbIds(links: MediaLink[]): Promise<MediaLink[]> {
  return Promise.all(
    links.map(async (link) => {
      if (link.imdb) return link;
      const found = await resolveImdb(lookupTitles(link), link.type, link.year);
      return found ? { ...link, imdb: found.id, year: link.year ?? found.year } : link;
    }),
  );
}

export async function findByImdb(imdb: string, title?: string, year?: number): Promise<MediaLink | null> {
  const clean = imdb.trim();
  if (!/^tt\d+$/.test(clean)) return null;

  const meta = await imdbMeta(clean);
  const queries = [title, meta?.title].filter((value): value is string => Boolean(value));

  for (const query of queries) {
    const results = await searchItems(query, 24);
    const exact = results.filter((link) => link.imdb === clean);
    if (exact.length) return rankCandidates(exact, year ?? meta?.year, meta?.type)[0];
  }
  return null;
}

export async function watchPage(id: string, slug: string, episode: number, audio: 'sub' | 'dub') {
  const ep = Math.max(1, episode);
  const path = '/watch/' + id + '/' + (slug || slugFor(id)) + '?ep=' + ep + '&audio=' + audio;
  const html = await cachedGet(path);
  return parsePage(html);
}

export async function trendingItems(): Promise<MediaLink[]> {
  const html = await cachedGet('/trending');
  return collectLinks(parsePage(html).server, html);
}
