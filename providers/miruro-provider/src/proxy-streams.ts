import type { ParsedWatch, ParsedObject } from './page-helpers.js';
import type { Track, Stream, WatchSource } from './types.js';
import { subtitlesOf, qualityOf, providerLabel, trackLabel, type SourceEntry } from './resolve.js';
import { proxyPath, subtitlePath } from './edge-helpers.js';

/**
 * Hands streams out through the provider's own proxy. Both Stremio and Lampa
 * then play HLS without needing Origin/Referer on every segment.
 */
export function throughProxy(
  source: WatchSource,
  entries: SourceEntry[],
  watch: ParsedWatch | null,
  track: Track,
  origin: string,
): Stream[] {
  const subs = subtitlesOf(watch, track === 'dub' ? 'dub' : track).map((sub) => ({
    url: subtitlePath(origin, sub.url),
    lang: sub.lang,
    label: sub.label,
  }));
  const names = new Set<string>();

  return entries.map((entry, index) => {
    const parts = [providerLabel(entry.provider), trackLabel(track)];
    let title = parts.join(' | ');
    if (names.has(title)) title = parts.join(' | ') + ' (' + entry.server + ')';
    names.add(title);

    return {
      id: 'miruro-' + source.id + '-' + (source.episode ?? 1) + '-' + track + '-' + index,
      title,
      url: proxyPath(origin, entry.url),
      quality: qualityOf(entry.url),
      source: 'miruro-provider',
      subtitles: subs.length ? subs : undefined,
    };
  });
}

export type { ParsedObject };
