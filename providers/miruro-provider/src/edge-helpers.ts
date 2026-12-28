import fetch from 'node-fetch';
import { headersFor } from './resolve.js';
import { rememberEdge } from './edge-hosts.js';

/**
 * Miruro's HLS edges only answer with the Origin/Referer pair they were issued
 * for, and they swap hosts without warning. The provider therefore hands out
 * `/proxy?u=<url>` links: this route fetches each manifest and segment with the
 * right headers and rewrites manifests so every child URL goes through it.
 */

export const DEFAULT_HEADERS: Record<string, string> = {
  Origin: 'https://ultracloud.cc',
  Referer: 'https://ultracloud.cc/',
};

const USER_AGENT =
  process.env.MIRURO_USER_AGENT ??
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

export function upstreamHeaders(url: string): Record<string, string> {
  const stored = headersFor(url);
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    ...DEFAULT_HEADERS,
  };
  if (stored) for (const [key, value] of Object.entries(stored)) headers[key] = value;
  return headers;
}

export function proxyPath(origin: string, target: string): string {
  return origin + '/proxy?u=' + encodeURIComponent(target);
}

export function subtitlePath(origin: string, target: string): string {
  return origin + '/subtitles?u=' + encodeURIComponent(target);
}

function absolute(line: string, base: string): string {
  return /^https?:\/\//i.test(line) ? line : new URL(line, base).toString();
}

export function rewriteManifest(body: string, remoteUrl: string, origin: string): string {
  const out: string[] = [];
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) {
      out.push('');
      continue;
    }
    if (line.startsWith('#EXT-X-MEDIA') || line.startsWith('#EXT-X-I-FRAME-STREAM-INF')) {
      out.push(
        line.replace(/URI="([^"]+)"/g, (_all, uri: string) => {
          const target = absolute(uri, remoteUrl);
          rememberEdge(target);
          return 'URI="' + proxyPath(origin, target) + '"';
        }),
      );
      continue;
    }
    if (line.startsWith('#')) {
      out.push(raw);
      continue;
    }
    const target = absolute(line, remoteUrl);
    rememberEdge(target);
    out.push(proxyPath(origin, target));
  }
  return out.join('\n');
}

export function contentTypeFor(url: string, upstream: string | null): string {
  if (upstream && upstream !== 'application/octet-stream') return upstream;
  const ext = (url.match(/\.([a-z0-9]{2,4})(?:[?#]|$)/i) ?? [])[1]?.toLowerCase();
  const table: Record<string, string> = {
    m3u8: 'application/vnd.apple.mpegurl',
    ts: 'video/mp2t',
    vtt: 'text/vtt',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
  };
  return (ext && table[ext]) || 'application/octet-stream';
}

/** Public base of this provider's /proxy and /subtitles routes, e.g. https://host/miruro behind a path prefix. */
export const PUBLIC_URL = (process.env.MIRURO_PUBLIC_URL ?? '').replace(/\/+$/, '');

export function originOf(headers: Record<string, unknown>, protocol: string): string {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = headers['x-forwarded-proto'] ?? protocol ?? 'http';
  const host = headers['x-forwarded-host'] ?? headers.host;
  return proto + '://' + host;
}

export async function proxyFetch(url: string): Promise<{ status: number; type: string; body: string }> {
  const res = await fetch(url, { headers: upstreamHeaders(url), redirect: 'follow' });
  return {
    status: res.status,
    type: res.headers.get('content-type') ?? '',
    body: await res.text(),
  };
}

/** Returns a manifest rewritten for the proxy, or null when the URL is not one. */
export async function manifestFor(url: string, origin: string): Promise<string | null> {
  const res = await proxyFetch(url);
  if (res.status !== 200 || !res.body.trimStart().startsWith('#EXTM3U')) return null;
  return rewriteManifest(res.body, url, origin);
}
