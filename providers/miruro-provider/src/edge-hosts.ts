export const EDGE_HOSTS = new Set<string>();

export const EDGE_SUFFIXES = [
  'top',
  'world',
  'buzz',
  'site',
  'com',
  'cc',
  'net',
  'xyz',
  'club',
  'live',
  'online',
];

export function rememberEdge(url: string) {
  const host = hostOf(url);
  if (!host) return;
  EDGE_HOSTS.add(host);
  if (EDGE_HOSTS.size > 1000) {
    const first = EDGE_HOSTS.values().next().value;
    if (first) EDGE_HOSTS.delete(first);
  }
}

export function hostOf(url: string): string | null {
  const match = url.match(/^https?:\/\/([^/?#]+)/i);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Miruro rotates its media hosts constantly (kept.top, valley78.top,
 * rosestones.top, ...), so a fresh host is expected. Only fail on URLs that
 * are clearly not media endpoints, and let the mirror fallbacks retry.
 */
export function looksLikeEdge(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  if (EDGE_HOSTS.has(host)) return true;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) && url.startsWith('https://')) return true;
  return false;
}
