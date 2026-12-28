import fetch from 'node-fetch';
import { aliasesFor, type ImdbCandidate } from './imdb-score.js';
import { pickCandidate, type CandidatePool } from './imdb-pick.js';

/**
 * Miruro rows usually carry IMDb ids, but a few do not. Cinemeta (the
 * catalogue Stremio ships with) resolves an id from a title for those, which
 * keeps the Lampa plugin working when it looks a stream up by name.
 */

const USER_AGENT =
  process.env.MIRURO_USER_AGENT ??
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

const cache = new Map<string, { expires: number; value: Promise<ImdbCandidate | null> }>();

export function lookupTitles(link: { title: string; slug: string }): string[] {
  const out = [link.title];
  const slugTitle = link.slug.replace(/-+/g, ' ').trim();
  if (slugTitle && slugTitle.toLowerCase() !== link.title.toLowerCase()) out.push(slugTitle);
  return out.filter(Boolean);
}

export function resolveImdb(titles: string[], type?: 'movie' | 'series', year?: number): Promise<ImdbCandidate | null> {
  const key = (type ?? 'any') + '|' + titles.map((t) => t.toLowerCase()).join('|') + '|' + (year ?? '');
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;

  const value = lookup(titles, type, year);
  cache.set(key, { expires: Date.now() + 86400000, value });
  return value;
}

async function lookup(titles: string[], type?: 'movie' | 'series', year?: number): Promise<ImdbCandidate | null> {
  const kinds: Array<'series' | 'movie'> = type ? [type] : ['series', 'movie'];
  const pool: CandidatePool = { series: [], movie: [] };
  const seen = new Set<string>();

  for (const title of titles.slice(0, 3)) {
    for (const kind of kinds) {
      const url = 'https://v3-cinemeta.strem.io/catalog/' + kind + '/top/search=' + encodeURIComponent(title) + '.json';
      try {
        const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          metas?: Array<{ id?: string; name?: string; releaseInfo?: string }>;
        };
        for (const meta of data.metas ?? []) {
          if (!meta.id || !/^tt\d+$/.test(meta.id) || !meta.name || seen.has(meta.id)) continue;
          seen.add(meta.id);
          const release = Number((meta.releaseInfo ?? '').match(/(?:19|20)\d{2}/)?.[0]);
          pool[kind].push({
            id: meta.id,
            title: meta.name,
            year: Number.isFinite(release) ? release : undefined,
            type: kind,
          });
        }
      } catch {
        continue;
      }
    }
  }

  return pickCandidate(pool, aliasesFor(titles), type, year);
}
