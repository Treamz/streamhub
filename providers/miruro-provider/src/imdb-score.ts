import type { MediaLink } from './page-helpers.js';

export interface ImdbCandidate {
  id: string;
  title: string;
  year?: number;
  type?: 'movie' | 'series';
}

export interface ImdbMeta {
  title?: string;
  year?: number;
  type?: 'movie' | 'series';
}

export function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function scoreCandidate(candidate: ImdbCandidate, title: string): number {
  if (!title) return 0;
  const a = normalize(candidate.title);
  const b = normalize(title);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.startsWith(b) || b.startsWith(a)) return 85;
  const tokens = b.split(' ').filter(Boolean);
  const matched = tokens.filter((token) => a.includes(token)).length;
  return Math.round((matched / Math.max(tokens.length, 1)) * 70);
}

/** Miruro names most anime in romaji; Cinemeta uses English. Alternates bridge the two. */
export const TITLE_ALIASES: Record<string, string[]> = {
  'sousou no frieren': ["frieren beyond journey's end"],
  'shingeki no kyojin': ['attack on titan'],
  'kimetsu no yaiba': ['demon slayer'],
  'boku no hero academia': ['my hero academia'],
  'yakusoku no neverland': ['the promised neverland'],
  'kaguya-sama wa kokurasetai': ['kaguya sama love is war'],
  'tate no yuusha no nariagari': ['the rising of the shield hero'],
  'tensei shitara slime datta ken': ['that time i got reincarnated as a slime'],
  'kono subarashii sekai ni shukufuku wo': ['konosuba'],
};

export function aliasesFor(titles: string[]): string[] {
  const out = [...titles];
  for (const title of titles) {
    const key = normalize(title);
    for (const alias of TITLE_ALIASES[key] ?? []) out.push(alias);
    for (const [original, list] of Object.entries(TITLE_ALIASES)) {
      for (const alias of list) {
        const normalAlias = normalize(alias);
        if (key.includes(normalAlias) || normalAlias.includes(key)) out.push(original);
      }
    }
  }
  return [...new Set(out)];
}

/** Prefers rows of the requested type and, for a known year, the closest one. */
export function rankCandidates(links: MediaLink[], year?: number, type?: 'movie' | 'series'): MediaLink[] {
  const wanted = type ? links.filter((link) => link.type === type) : links;
  const pool = wanted.length ? wanted : links;
  if (!year) return pool;

  return pool
    .map((link, index) => ({ link, index, distance: link.year ? Math.abs(link.year - year) : 5 }))
    .sort((a, b) => a.distance - b.distance || a.index - b.index)
    .map((row) => row.link);
}
