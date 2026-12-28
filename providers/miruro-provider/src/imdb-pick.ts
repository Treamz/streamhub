import { normalize, scoreCandidate, type ImdbCandidate } from './imdb-score.js';

export interface CandidatePool {
  series: ImdbCandidate[];
  movie: ImdbCandidate[];
}

/**
 * Miruro lists anime under romaji titles, while Cinemeta (Stremio's own
 * catalogue) uses the English ones. Every alternate spelling is tried; the
 * best score wins and a year off by more than one is rejected.
 */
export function pickCandidate(
  pool: CandidatePool,
  titles: string[],
  type?: 'movie' | 'series',
  year?: number,
): ImdbCandidate | null {
  const rows = type ? pool[type] : pool.series.concat(pool.movie);
  if (!rows.length || !titles.length) return null;

  const needles = titles.map(normalize).filter(Boolean);
  let best: ImdbCandidate | null = null;
  let bestScore = 0;

  for (const candidate of rows) {
    for (const needle of needles) {
      const value = scoreCandidate(candidate, needle);
      if (value > bestScore) {
        bestScore = value;
        best = candidate;
      }
    }
  }

  if (!best || bestScore < 70) return null;
  if (year && best.year && Math.abs(best.year - year) > 1) return null;
  return best;
}
