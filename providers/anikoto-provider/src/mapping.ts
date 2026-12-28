/**
 * IMDb (Cinemeta numbering) or Kitsu id -> AniList id + episode number.
 *
 * Fribb's anime-lists ties every AniList entry to its IMDb id and TVDB/TMDB season. An IMDb
 * season can hold several AniList entries (split cours); they are walked in order with their
 * episode counts from AniList. A long-running show listed as one entry without a season (One
 * Piece, Naruto) gets the absolute episode number from Cinemeta's episode list.
 */

const LIST_URL = process.env.ANIME_LIST_URL ?? 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json';
const CINEMETA = (process.env.CINEMETA_URL ?? 'https://v3-cinemeta.strem.io').replace(/\/+$/, '');
const DAY = 86_400_000;

interface Entry {
  type?: string;
  anilist_id?: number;
  kitsu_id?: number;
  imdb_id?: string[] | null;
  season?: { tvdb?: number; tmdb?: number } | null;
}

export interface Target {
  anilist: number;
  episode: number;
}

let byImdb = new Map<string, Entry[]>();
let byKitsu = new Map<number, Entry>();
let loadedAt = 0;
let loading: Promise<void> | null = null;

async function loadList(): Promise<void> {
  if (Date.now() - loadedAt < DAY && byImdb.size) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const res = await fetch(LIST_URL, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error('anime list status ' + res.status);
      const rows = (await res.json()) as Entry[];
      const imdb = new Map<string, Entry[]>();
      const kitsu = new Map<number, Entry>();
      for (const r of rows) {
        if (!r.anilist_id) continue;
        if (r.kitsu_id) kitsu.set(r.kitsu_id, r);
        for (const id of r.imdb_id ?? []) {
          if (!imdb.has(id)) imdb.set(id, []);
          imdb.get(id)!.push(r);
        }
      }
      byImdb = imdb;
      byKitsu = kitsu;
      loadedAt = Date.now();
    } finally {
      loading = null;
    }
  })();
  return loading;
}

export function warmList(): Promise<void> {
  return loadList();
}

const isMovie = (e: Entry) => e.type === 'MOVIE';
const isSeries = (e: Entry) => e.type === 'TV' || e.type === 'ONA' || e.type === 'TV_SHORT';

export async function fromKitsu(kitsu: number, episode?: number): Promise<Target | null> {
  await loadList();
  const e = byKitsu.get(kitsu);
  return e?.anilist_id ? { anilist: e.anilist_id, episode: episode ?? 1 } : null;
}

export async function fromImdb(imdb: string, series: boolean, season?: number, episode?: number): Promise<Target | null> {
  await loadList();
  const rows = byImdb.get(imdb) ?? [];
  if (!series) {
    const m = rows.find(isMovie) ?? (rows.length === 1 ? rows[0] : undefined);
    return m?.anilist_id ? { anilist: m.anilist_id, episode: 1 } : null;
  }
  const s = season ?? 1;
  const e = episode ?? 1;
  const tv = rows.filter(isSeries);
  if (!tv.length) return null;

  let parts = tv.filter((r) => r.season?.tvdb === s);
  if (!parts.length) parts = tv.filter((r) => r.season?.tmdb === s && r.season?.tvdb == null);
  if (!parts.length) parts = tv.filter((r) => r.season?.tmdb === s);
  if (parts.length === 1) return { anilist: parts[0].anilist_id!, episode: e };
  if (parts.length > 1) return walk(parts.map((p) => p.anilist_id!), e);

  // One entry for the whole show: Cinemeta's seasons are counted through.
  const whole = tv.filter((r) => !r.season || r.season.tvdb == null);
  if (whole.length === 1) {
    const abs = s === 1 ? e : await absoluteEpisode(imdb, s, e);
    return abs ? { anilist: whole[0].anilist_id!, episode: abs } : null;
  }
  if (tv.length === 1 && s === 1) return { anilist: tv[0].anilist_id!, episode: e };
  return null;
}

/** Split cours of one season: the episode lands in the part its number falls on. */
async function walk(ids: number[], episode: number): Promise<Target | null> {
  const counts = await episodeCounts(ids);
  let left = episode;
  for (const id of ids) {
    const n = counts.get(id);
    if (!n || left <= n) return { anilist: id, episode: left };
    left -= n;
  }
  return null;
}

const countCache = new Map<number, { at: number; n: number | null }>();

async function episodeCounts(ids: number[]): Promise<Map<number, number | null>> {
  const out = new Map<number, number | null>();
  const missing = ids.filter((id) => {
    const c = countCache.get(id);
    if (c && Date.now() - c.at < DAY / 2) out.set(id, c.n);
    return !out.has(id);
  });
  if (missing.length) {
    const query = 'query($ids:[Int]){Page(perPage:50){media(id_in:$ids){id episodes nextAiringEpisode{episode}}}}';
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables: { ids: missing } }),
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json()) as {
      data?: { Page?: { media?: Array<{ id: number; episodes: number | null; nextAiringEpisode: { episode: number } | null }> } };
    };
    for (const m of data.data?.Page?.media ?? []) {
      // Still airing: the count is unknown, so this part takes every episode past the earlier ones.
      const n = m.nextAiringEpisode ? null : m.episodes;
      countCache.set(m.id, { at: Date.now(), n });
      out.set(m.id, n);
    }
  }
  return out;
}

const metaCache = new Map<string, { at: number; videos: Array<{ season: number; episode: number }> }>();

async function absoluteEpisode(imdb: string, season: number, episode: number): Promise<number | null> {
  let hit = metaCache.get(imdb);
  if (!hit || Date.now() - hit.at > DAY / 2) {
    const res = await fetch(`${CINEMETA}/meta/series/${imdb}.json`, { signal: AbortSignal.timeout(5000) });
    const data = (await res.json()) as { meta?: { videos?: Array<{ season?: number; episode?: number }> } };
    const videos = (data.meta?.videos ?? [])
      .filter((v) => (v.season ?? 0) > 0 && (v.episode ?? 0) > 0)
      .map((v) => ({ season: v.season!, episode: v.episode! }));
    hit = { at: Date.now(), videos };
    metaCache.set(imdb, hit);
  }
  const before = hit.videos.filter((v) => v.season < season).length;
  return before ? before + episode : null;
}
