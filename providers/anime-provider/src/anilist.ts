/**
 * Anime lists from AniList (GraphQL, no key), each title turned into its IMDb id with Fribb's
 * anime-lists. Titles without an IMDb id are left out: Stremio opens the IMDb card from
 * Cinemeta and asks every source for streams by that id.
 */

const ANILIST = process.env.ANILIST_URL ?? 'https://graphql.anilist.co';
const LIST_URL = process.env.ANIME_LIST_URL ?? 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json';
const USER_AGENT = 'Mozilla/5.0 (compatible; StreamHub)';
const DAY = 86_400_000;
const PER_PAGE = 50;
/** AniList pages read for one list at most (50 titles each, before titles without IMDb are dropped). */
const MAX_PAGES = 8;

export const GENRES = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music',
  'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
];

export interface Item {
  id: string;
  imdb: string;
  title: string;
  type: 'movie' | 'series';
  poster?: string;
  background?: string;
  overview?: string;
  genres?: string[];
  year?: number;
  releaseInfo?: string;
}

interface Media {
  id: number;
  format?: string | null;
  isAdult?: boolean;
  title: { english?: string | null; romaji?: string | null };
  coverImage?: { extraLarge?: string | null; large?: string | null } | null;
  bannerImage?: string | null;
  description?: string | null;
  genres?: string[] | null;
  seasonYear?: number | null;
  startDate?: { year?: number | null } | null;
  episodes?: number | null;
}

// ---- Fribb: AniList id -> IMDb id --------------------------------------------------------

let imdbByAnilist = new Map<number, string>();
let loadedAt = 0;
let loading: Promise<void> | null = null;

async function loadList(): Promise<void> {
  if (Date.now() - loadedAt < DAY && imdbByAnilist.size) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const res = await fetch(LIST_URL, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error('anime list status ' + res.status);
      const rows = (await res.json()) as Array<{ anilist_id?: number; imdb_id?: string[] | string | null }>;
      const map = new Map<number, string>();
      for (const r of rows) {
        const imdb = Array.isArray(r.imdb_id) ? r.imdb_id[0] : r.imdb_id;
        if (r.anilist_id && imdb && /^tt\d+$/.test(imdb)) map.set(r.anilist_id, imdb);
      }
      imdbByAnilist = map;
      loadedAt = Date.now();
    } finally {
      loading = null;
    }
  })();
  return loading;
}

export const warmList = () => loadList();

// ---- AniList --------------------------------------------------------------------------------

const MEDIA_FIELDS = `id format isAdult title { english romaji } coverImage { extraLarge large } bannerImage
  description(asHtml: false) genres seasonYear startDate { year } episodes`;

async function anilist<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetch(ANILIST, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': USER_AGENT },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`AniList ${res.status}`);
  const body = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (!body.data) throw new Error(`AniList: ${body.errors?.[0]?.message ?? 'no data'}`);
  return body.data;
}

function cleanText(text?: string | null): string | undefined {
  if (!text) return undefined;
  return text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim() || undefined;
}

function toItem(m: Media, type: Item['type'], note?: string): Item | null {
  if (m.isAdult) return null;
  const imdb = imdbByAnilist.get(m.id);
  if (!imdb) return null;
  const year = m.seasonYear ?? m.startDate?.year ?? undefined;
  const overview = cleanText(m.description);
  return {
    id: imdb,
    imdb,
    title: m.title.english || m.title.romaji || imdb,
    type,
    poster: m.coverImage?.extraLarge || m.coverImage?.large || undefined,
    background: m.bannerImage || undefined,
    overview: note ? (overview ? `${note}\n\n${overview}` : note) : overview,
    genres: m.genres ?? undefined,
    year,
    releaseInfo: note ?? (year ? String(year) : undefined),
  };
}

const SERIES_FORMATS = ['TV', 'TV_SHORT', 'ONA'];

/** AniList's seasons: Winter = Jan–Mar, Spring = Apr–Jun, Summer = Jul–Sep, Fall = Oct–Dec. */
function currentSeason(now = new Date()): { season: string; year: number } {
  const month = now.getUTCMonth();
  return { season: ['WINTER', 'SPRING', 'SUMMER', 'FALL'][Math.floor(month / 3)], year: now.getUTCFullYear() };
}

export interface ListSpec {
  id: string;
  type: Item['type'];
  name: string;
  /** Minutes the list is kept. */
  ttl: number;
  genres?: boolean;
}

export const LISTS: ListSpec[] = [
  { id: 'anime-new', type: 'series', name: 'Anime · New episodes', ttl: 15 },
  { id: 'anime-trending', type: 'series', name: 'Anime · Trending', ttl: 60, genres: true },
  { id: 'anime-season', type: 'series', name: 'Anime · This season', ttl: 180, genres: true },
  { id: 'anime-top', type: 'series', name: 'Anime · Top rated', ttl: 720, genres: true },
  { id: 'anime-movies', type: 'movie', name: 'Anime · Movies', ttl: 720, genres: true },
];

/** One AniList page of a list, turned into items (fewer than 50: titles without IMDb drop out). */
async function fetchPage(spec: ListSpec, page: number, genre?: string): Promise<{ items: Item[]; more: boolean }> {
  await loadList();
  if (spec.id === 'anime-new') {
    // Episodes aired in the last two weeks, newest first; a show is listed once, at its latest episode.
    const now = Math.floor(Date.now() / 1000);
    const data = await anilist<{ Page: { pageInfo: { hasNextPage: boolean }; airingSchedules: Array<{ episode: number; airingAt: number; media: Media }> } }>(
      `query ($page: Int, $from: Int, $to: Int) { Page(page: $page, perPage: ${PER_PAGE}) { pageInfo { hasNextPage }
        airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME_DESC) { episode airingAt media { ${MEDIA_FIELDS} } } } }`,
      { page, from: now - 14 * 86_400, to: now },
    );
    const items = data.Page.airingSchedules
      .filter((s) => SERIES_FORMATS.includes(s.media.format ?? ''))
      .map((s) => toItem(s.media, 'series', `Episode ${s.episode}`))
      .filter((x): x is Item => Boolean(x));
    return { items, more: data.Page.pageInfo.hasNextPage };
  }

  const vars: Record<string, unknown> = { page, genre: genre || undefined };
  let filter = '';
  let sort = 'POPULARITY_DESC';
  if (spec.id === 'anime-trending') {
    filter = 'format_in: $formats, status_in: [RELEASING, FINISHED]';
    sort = 'TRENDING_DESC';
  } else if (spec.id === 'anime-season') {
    const { season, year } = currentSeason();
    Object.assign(vars, { season, year });
    filter = 'format_in: $formats, season: $season, seasonYear: $year';
  } else if (spec.id === 'anime-top') {
    filter = 'format_in: $formats';
    sort = 'SCORE_DESC';
  } else if (spec.id === 'anime-movies') {
    filter = 'format_in: $formats';
  }
  vars.formats = spec.type === 'movie' ? ['MOVIE'] : SERIES_FORMATS;
  // GraphQL refuses variables that are declared and not used.
  const declared = ['$page: Int', '$genre: String', '$formats: [MediaFormat]', ...(vars.season ? ['$season: MediaSeason', '$year: Int'] : [])];
  const data = await anilist<{ Page: { pageInfo: { hasNextPage: boolean }; media: Media[] } }>(
    `query (${declared.join(', ')}) {
      Page(page: $page, perPage: ${PER_PAGE}) { pageInfo { hasNextPage }
        media(type: ANIME, isAdult: false, genre: $genre, sort: [${sort}], ${filter}) { ${MEDIA_FIELDS} } } }`,
    vars,
  );
  const items = data.Page.media.map((m) => toItem(m, spec.type)).filter((x): x is Item => Boolean(x));
  return { items, more: data.Page.pageInfo.hasNextPage };
}

interface Cached {
  items: Item[];
  seen: Set<string>;
  page: number;
  more: boolean;
  at: number;
  busy?: Promise<void>;
}

const cache = new Map<string, Cached>();

/** Items [skip, skip + 50) of a list, reading more AniList pages as Stremio scrolls. */
export async function listPage(spec: ListSpec, skip = 0, genre?: string): Promise<Item[]> {
  const key = `${spec.id}|${genre ?? ''}`;
  let c = cache.get(key);
  if (!c || Date.now() - c.at > spec.ttl * 60_000) {
    const fresh: Cached = { items: [], seen: new Set(), page: 0, more: true, at: Date.now() };
    try {
      await grow(fresh, spec, genre, PER_PAGE);
      cache.set(key, (c = fresh));
    } catch (err) {
      if (!c) throw err; // nothing older to show
    }
  }
  if (c.items.length < skip + PER_PAGE && c.more && c.page < MAX_PAGES) {
    try {
      await grow(c, spec, genre, skip + PER_PAGE);
    } catch {
      /* show what is there */
    }
  }
  return c.items.slice(skip, skip + PER_PAGE);
}

async function grow(c: Cached, spec: ListSpec, genre: string | undefined, want: number): Promise<void> {
  while (c.busy) await c.busy;
  c.busy = (async () => {
    while (c.items.length < want && c.more && c.page < MAX_PAGES) {
      const { items, more } = await fetchPage(spec, c.page + 1, genre);
      c.page += 1;
      c.more = more;
      for (const item of items) {
        if (c.seen.has(item.id)) continue; // seasons of one show share its IMDb id
        c.seen.add(item.id);
        c.items.push(item);
      }
    }
  })();
  try {
    await c.busy;
  } finally {
    c.busy = undefined;
  }
}
