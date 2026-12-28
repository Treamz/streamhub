import type { ParsedObject, ParsedWatch } from './page-helpers.js';
import type { Stream, Subtitle, Track, WatchSource } from './types.js';

/**
 * Miruro resolves streams from several backends. Most of them hand back an
 * HLS manifest that only answers with an Origin/Referer pair, so the direct
 * URL is not playable in Stremio or Lampa by itself. This module flattens the
 * track data, names the sources and remembers the headers each URL needs.
 */

export interface SourceEntry {
  track: Track;
  provider: string;
  server: string;
  url: string;
  headers?: Record<string, string>;
}

const HEADER_STORE = new Map<string, Record<string, string>>();

const TRACK_LABELS: Record<Track, string> = {
  sub: 'Sub',
  dub: 'Dub',
  ssub: 'Hard sub',
};

const PROVIDER_LABELS: Record<string, string> = {
  sun: 'Miruro',
  bee: 'Megaplay',
  hop: 'Krussdomi',
  bun: 'Embed',
  kiwi: 'Kiwi',
  knob: 'Knob',
  cog: 'Cog',
  ally: 'Ally',
};

export function trackLabel(track: Track): string {
  return TRACK_LABELS[track] ?? track;
}

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

/** Every playable entry of one audio track, in the provider order miruro uses. */
export function collectEntries(watch: ParsedWatch | null, track: Track): SourceEntry[] {
  const data = watch?.[track];
  if (!data || !Array.isArray(data.providers)) return [];

  const out: SourceEntry[] = [];
  const seen = new Set<string>();

  for (const provider of data.providers as ParsedObject[]) {
    const name = String(provider?.provider ?? '');
    for (const server of (provider?.servers ?? []) as ParsedObject[]) {
      const headers = normalizeHeaders(server?.headers);
      for (const stream of (server?.streams ?? []) as ParsedObject[]) {
        const url = String(stream?.url ?? '');
        if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
        seen.add(url);
        rememberHeaders(url, headers);
        out.push({ track, provider: name, server: String(server?.server ?? 'server'), url, headers });
      }
    }
  }
  return out;
}

function normalizeHeaders(input: unknown): Record<string, string> | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (typeof value === 'string' && value) out[key] = value;
  }
  if (!Object.keys(out).length) return undefined;
  if (!out.Origin && out.Referer) out.Origin = originOf(out.Referer);
  return out;
}

function originOf(url: string): string {
  const match = url.match(/^(https?:\/\/[^/]+)/i);
  return match ? match[1] : url;
}

function rememberHeaders(url: string, headers?: Record<string, string>) {
  if (!headers) return;
  HEADER_STORE.set(url, headers);
  if (HEADER_STORE.size > 2000) {
    const oldest = HEADER_STORE.keys().next().value;
    if (oldest) HEADER_STORE.delete(oldest);
  }
}

export function headersFor(url: string): Record<string, string> | undefined {
  return HEADER_STORE.get(url);
}

export function subtitlesOf(watch: ParsedWatch | null, track: Track): Subtitle[] {
  const data = watch?.[track];
  if (!data) return [];

  // Subtitles hang off each provider entry, not off the track itself.
  const lists: ParsedObject[][] = [];
  const trackSubs = (data as ParsedObject).subtitles;
  if (Array.isArray(trackSubs)) lists.push(trackSubs as ParsedObject[]);
  for (const provider of (Array.isArray(data.providers) ? data.providers : []) as ParsedObject[]) {
    if (Array.isArray(provider?.subtitles)) lists.push(provider.subtitles as ParsedObject[]);
  }

  const out: Subtitle[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const row of list) {
      const url = String(row?.file ?? '');
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      out.push({ url, lang: String(row?.language ?? ''), label: String(row?.label ?? '') });
    }
  }
  return out;
}

export function qualityOf(url: string): string | undefined {
  const match = url.match(/(2160|1440|1080|720|480|360|240)p/i);
  return match ? match[1] + 'p' : undefined;
}

/** Canonical stream rows for one track. */
export function toStreams(source: WatchSource, entries: SourceEntry[], watch: ParsedWatch | null, track: Track): Stream[] {
  const subtitles = subtitlesOf(watch, track === 'dub' ? 'dub' : track);
  const names = new Set<string>();

  return entries.map((entry, index) => {
    const parts = [providerLabel(entry.provider), trackLabel(track)];
    let title = parts.join(' | ');
    if (names.has(title)) title = `${parts.join(' | ')} (${entry.server})`;
    names.add(title);

    return {
      id: `miruro-${source.id}-${source.episode ?? 1}-${track}-${index}`,
      title,
      url: entry.url,
      quality: qualityOf(entry.url),
      source: 'miruro-provider',
      subtitles: subtitles.length ? subtitles : undefined,
      behaviorHints: entry.headers ? { notWebReady: true, proxyHeaders: { request: entry.headers } } : undefined,
    };
  });
}
