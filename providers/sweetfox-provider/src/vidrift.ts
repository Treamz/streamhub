/**
 * SweetFox's "VidRift" player (embed.vidrift.net). Its embed page carries `var embedMeta = {…}`
 * with `bigbangUrl`, a ready HLS master. The page only opens with browser navigation headers.
 * The master, its playlists and segments open from any IP without headers (segments are fMP4
 * with a .jpg name), so the link is handed out as is.
 *
 * Cloudflare in front of the page refuses Node's fetch by its TLS fingerprint (403) and lets
 * curl through, so the page is fetched with curl (execFile, no shell).
 */

import { execFile } from 'node:child_process';

const USER_AGENT =
  process.env.SWEETFOX_USER_AGENT ??
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';
const BASE = (process.env.VIDRIFT_URL ?? 'https://embed.vidrift.net').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.VIDRIFT_TIMEOUT_MS ?? 6000);

const PAGE_HEADERS = {
  'User-Agent': USER_AGENT,
  Referer: 'https://sweetfox.st/',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'iframe',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'cross-site',
};

export interface VidriftStream {
  url: string;
  resolution?: string;
  audio: string[];
}

export async function resolveVidrift(tmdb: number, season?: number, episode?: number): Promise<VidriftStream | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const path = season != null && episode != null ? `tv/${tmdb}/${season}/${episode}` : `movie/${tmdb}`;
  const page = await curlGet(`${BASE}/embed/${path}?brandColor=ffffff&hide=next,episodes`, PAGE_HEADERS);
  if (page.status === 404) return null;
  if (page.status !== 200) throw new Error('vidrift page status ' + page.status);
  const html = page.body;
  const m = html.match(/var embedMeta = (\{.*?\});/);
  if (!m) throw new Error('vidrift page changed: no embedMeta');
  const meta = JSON.parse(m[1]) as { bigbangUrl?: string; unreleased?: unknown };
  const url = meta.bigbangUrl;
  if (!url || !/^https:\/\//.test(url)) return null;

  const master = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal });
  const text = master.ok ? await master.text() : '';
  if (!text.startsWith('#EXTM3U')) return null;
  let best: [number, number] | null = null;
  for (const r of text.matchAll(/RESOLUTION=(\d+)x(\d+)/g)) {
    const v: [number, number] = [Number(r[1]), Number(r[2])];
    if (!best || v[0] * v[1] > best[0] * best[1]) best = v;
  }
  const audio = [...text.matchAll(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*?NAME="([^"]+)"/g)].map((a) => a[1]);
  return { url, resolution: best ? `${best[0]}x${best[1]}` : undefined, audio: [...new Set(audio)] };
}

/** GET through the curl binary; the status comes on the last line after a marker. */
function curlGet(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  const args = ['-s', '--compressed', '--max-time', String(Math.ceil(TIMEOUT_MS / 1000)), '-w', '\n__STATUS__%{http_code}'];
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  args.push(url);
  return new Promise((resolve, reject) => {
    execFile('curl', args, { maxBuffer: 8 * 1024 * 1024, timeout: TIMEOUT_MS + 1000 }, (err, stdout) => {
      if (err && !stdout) return reject(new Error('curl failed: ' + err.message));
      const i = stdout.lastIndexOf('\n__STATUS__');
      if (i < 0) return reject(new Error('curl gave no status'));
      resolve({ status: Number(stdout.slice(i + 11)), body: stdout.slice(0, i) });
    });
  });
}
