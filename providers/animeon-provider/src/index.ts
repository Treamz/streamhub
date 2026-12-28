import Fastify from 'fastify';
import fetch from 'node-fetch';

interface QueryRequest {
  query?: string;
  imdb?: string;
  href?: string;
  limit?: number;
  season?: number;
  episode?: number;
  year?: number;
  type?: 'movie' | 'series' | 'any';
}

interface Stream {
  id: string;
  title?: string;
  url: string;
  quality?: string;
  source?: string;
}

interface Item {
  id: string;
  title: string;
  type: 'movie' | 'series';
  year?: number;
  poster?: string;
  streams?: Stream[];
}

type AnimeOnSearchItem = {
  id: number | string;
  titleUa?: string;
  titleEn?: string;
  episodes?: number;
  releaseDate?: string;
  type?: string;
  image?: { preview?: string; original?: string };
};

type AnimeOnDetail = {
  id: number | string;
  titleUa?: string;
  titleEn?: string;
  releaseDate?: string;
  type?: string;
  image?: { preview?: string; original?: string };
};

type TranslationEntry = {
  translation?: {
    id?: number | string;
    name?: string;
    isSub?: boolean;
  };
  player?: Array<{
    id?: number | string;
    name?: string;
    episodesCount?: number;
  }>;
};

type PlayerEpisodesResponse = {
  episodes?: Array<{
    id?: number | string;
    episode?: number;
    videoUrl?: string;
    fileUrl?: string;
    poster?: string;
  }>;
};

const PORT = Number(process.env.PORT ?? 4600);
const BASE_URL = (process.env.ANIMEON_BASE_URL ?? 'https://animeon.club').replace(/\/+$/, '');
const USER_AGENT =
  process.env.ANIMEON_USER_AGENT ??
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

const API_ANIME = `${BASE_URL}/api/anime`;
const API_PLAYER = `${BASE_URL}/api/player`;

const fastify = Fastify({ logger: true });

fastify.get('/health', async () => ({ status: 'ok' }));

fastify.post<{ Body: QueryRequest }>('/query', async (request, reply) => {
  const { query, href, limit = 10, season, episode, year } = request.body ?? {};

  if (!query && !href) {
    reply.code(400);
    return { error: 'Provide query or href' };
  }

  try {
    const items: Item[] = [];

    if (href) {
      const detail = await loadItemByHref(href, request, season, episode);
      if (detail) items.push(detail);
    }

    if (query) {
      const searchResults = await searchAnime(query, limit, request);
      for (const row of searchResults) {
        const item = toItem(row);
        if (season !== undefined || episode !== undefined) {
          item.streams = await resolveStreamsByAnimeId(String(row.id), request, season, episode);
        }
        items.push(item);
      }
    }

    const filtered = year ? items.filter((i) => i.year === year) : items;

    if (filtered[0] && (!filtered[0].streams || !filtered[0].streams.length)) {
      const animeId = extractAnimeId(filtered[0].id);
      if (animeId) {
        filtered[0].streams = await resolveStreamsByAnimeId(animeId, request, season, episode);
      }
    }

    return { items: filtered, streams: filtered[0]?.streams ?? [] };
  } catch (err) {
    request.log.error({ err }, 'animeon failed');
    reply.code(502);
    return { error: (err as Error).message };
  }
});

async function searchAnime(query: string, limit: number, request: any): Promise<AnimeOnSearchItem[]> {
  const urls = [
    `${API_ANIME}?search=${encodeURIComponent(query)}`,
    `${API_ANIME}/search?=text=${encodeURIComponent(query)}`,
    `${API_ANIME}/search?text=${encodeURIComponent(query)}`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Referer: BASE_URL,
          Accept: 'application/json, text/plain, */*',
        },
      });
      if (!res.ok) {
        request.log.warn({ url, status: res.status }, 'animeon search non-200');
        continue;
      }

      const data = (await res.json()) as any;
      const rows = normalizeSearchPayload(data).slice(0, Math.max(1, limit));
      request.log.info({ url, count: rows.length }, 'animeon search');
      if (rows.length) return rows;
    } catch (err) {
      request.log.warn({ err, url }, 'animeon search failed');
    }
  }

  return [];
}

function normalizeSearchPayload(payload: any): AnimeOnSearchItem[] {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.result)) return payload.result;
  if (Array.isArray(payload.results)) return payload.results;
  if (payload.result && typeof payload.result === 'object') {
    return Object.values(payload.result);
  }
  return [];
}

function toItem(row: AnimeOnSearchItem): Item {
  const id = String(row.id);
  const title = row.titleUa || row.titleEn || `anime-${id}`;
  const type = detectType(row.type);
  const year = parseYear(row.releaseDate);
  const poster = posterUrl(row.image?.preview || row.image?.original);

  return {
    id: `${BASE_URL}/anime/${id}`,
    title,
    type,
    year,
    poster,
    streams: [],
  };
}

async function loadItemByHref(href: string, request: any, season?: number, episode?: number): Promise<Item | null> {
  const animeId = extractAnimeId(href);
  if (!animeId) return null;

  const detail = await fetchAnimeDetail(animeId, request);
  const title = detail?.titleUa || detail?.titleEn || `anime-${animeId}`;
  const poster = posterUrl(detail?.image?.preview || detail?.image?.original);
  const year = parseYear(detail?.releaseDate);
  const type = detectType(detail?.type);

  const streams = await resolveStreamsByAnimeId(animeId, request, season, episode);

  return {
    id: `${BASE_URL}/anime/${animeId}`,
    title,
    type,
    year,
    poster,
    streams,
  };
}

async function fetchAnimeDetail(animeId: string, request: any): Promise<AnimeOnDetail | null> {
  const url = `${API_ANIME}/${animeId}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Referer: `${BASE_URL}/`,
        Accept: 'application/json, text/plain, */*',
      },
    });
    if (!res.ok) {
      request.log.warn({ url, status: res.status }, 'animeon detail non-200');
      return null;
    }
    return (await res.json()) as AnimeOnDetail;
  } catch (err) {
    request.log.warn({ err, url }, 'animeon detail failed');
    return null;
  }
}

async function resolveStreamsByAnimeId(
  animeId: string,
  request: any,
  season?: number,
  episode?: number,
): Promise<Stream[]> {
  const translations = await fetchTranslations(animeId, request);
  if (!translations.length) return [];

  const targetEpisode = episode ?? 1;
  const streams: Stream[] = [];
  const dedupe = new Set<string>();

  for (const entry of translations) {
    const translationId = entry.translation?.id;
    const translationName = entry.translation?.name || 'Translation';
    const players = Array.isArray(entry.player) ? entry.player : [];
    if (!translationId || !players.length) continue;

    for (const player of players) {
      const playerId = player.id;
      const playerName = player.name || 'Player';
      if (!playerId) continue;

      const eps = await fetchEpisodes(animeId, String(playerId), String(translationId), request);
      if (!eps.length) continue;

      const matched = pickEpisode(eps, targetEpisode);
      const candidate = matched?.fileUrl || matched?.videoUrl;
      const normalized = normalizeHttp(candidate);
      if (!normalized || dedupe.has(normalized)) continue;

      dedupe.add(normalized);
      streams.push({
        id: `animeon-${streams.length}`,
        title: `${translationName} (${playerName})`,
        url: normalized,
        quality: qualityFrom(normalized),
        source: 'animeon-provider',
      });
    }
  }

  return streams;
}

async function fetchTranslations(animeId: string, request: any): Promise<TranslationEntry[]> {
  const url = `${API_PLAYER}/${animeId}/translations`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Referer: BASE_URL,
        Accept: 'application/json, text/plain, */*',
      },
    });
    if (!res.ok) {
      request.log.warn({ url, status: res.status }, 'animeon translations non-200');
      return [];
    }
    const data = (await res.json()) as any;
    return Array.isArray(data?.translations) ? data.translations : [];
  } catch (err) {
    request.log.warn({ err, url }, 'animeon translations failed');
    return [];
  }
}

async function fetchEpisodes(animeId: string, playerId: string, translationId: string, request: any) {
  const url = `${API_PLAYER}/${animeId}/episodes?take=100&skip=-1&playerId=${encodeURIComponent(playerId)}&translationId=${encodeURIComponent(translationId)}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Referer: BASE_URL,
        Accept: 'application/json, text/plain, */*',
      },
    });
    if (!res.ok) {
      request.log.warn({ url, status: res.status }, 'animeon episodes non-200');
      return [];
    }
    const data = (await res.json()) as PlayerEpisodesResponse;
    return Array.isArray(data.episodes) ? data.episodes : [];
  } catch (err) {
    request.log.warn({ err, url }, 'animeon episodes failed');
    return [];
  }
}

function pickEpisode(
  episodes: Array<{ id?: number | string; episode?: number; videoUrl?: string; fileUrl?: string }>,
  targetEpisode: number,
) {
  const exact = episodes.find((ep) => Number(ep.episode) === targetEpisode);
  if (exact) return exact;
  return episodes[0];
}

function detectType(input?: string): Item['type'] {
  const v = String(input || '').toLowerCase();
  if (v.includes('movie') || v.includes('film')) return 'movie';
  return 'series';
}

function parseYear(value?: string): number | undefined {
  const m = String(value ?? '').match(/(19|20)\d{2}/);
  return m ? Number(m[0]) : undefined;
}

function extractAnimeId(value?: string): string | null {
  const input = String(value || '').trim();
  if (!input) return null;
  const fromPath = input.match(/\/anime\/(\d+)/i)?.[1];
  if (fromPath) return fromPath;
  if (/^\d+$/.test(input)) return input;
  return null;
}

function posterUrl(value?: string): string | undefined {
  if (!value) return undefined;
  if (/^https?:\/\//i.test(value)) return value;
  return `${BASE_URL}/api/uploads/images/${value}`;
}

function normalizeHttp(value?: string): string | null {
  const url = String(value || '').trim().replace(/\\\//g, '/');
  if (!url) return null;
  if (url.startsWith('//')) return `https:${url}`;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/')) return `${BASE_URL}${url}`;
  return null;
}

function qualityFrom(url?: string): string | undefined {
  const m = String(url ?? '').match(/(2160|1440|1080|720|480|360|240)p?/i);
  return m ? `${m[1]}p` : undefined;
}

fastify
  .listen({ port: PORT, host: '0.0.0.0' })
  .catch((err) => {
    fastify.log.error(err, 'Failed to start animeon-provider');
    process.exit(1);
  });
