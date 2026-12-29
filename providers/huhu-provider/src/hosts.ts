import type { Resolved } from './huhu.js';

/**
 * File hosts that HUHU.TO's resolver doesn't know, read here: the stream is in the embed page,
 * as it is (lumacdn "Streamc", Vidmoly) or inside Dean Edwards' packer (Uqload, Filelions'
 * mirrors like morencius.com, StreamWish's like hanerix.com: `eval(function(p,a,c,k,e,d)…)`).
 */

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';

/** p,a,c,k,e,d -> the source it packs. */
export function unpack(html: string): string[] {
  const out: string[] = [];
  const re = /}\s*\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'((?:[^'\\]|\\.)*)'\.split\('\|'\)/g;
  for (const m of html.matchAll(re)) {
    const payload = m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
    const radix = Number(m[2]);
    const words = m[4].split('|');
    const decode = (w: string) => {
      let n = 0;
      for (const ch of w) {
        const d = /[0-9]/.test(ch) ? ch.charCodeAt(0) - 48 : /[a-z]/.test(ch) ? ch.charCodeAt(0) - 87 : ch.charCodeAt(0) - 29;
        n = n * radix + d;
      }
      return n;
    };
    out.push(payload.replace(/\b\w+\b/g, (w) => words[decode(w)] || w));
  }
  return out;
}

function firstStream(text: string, base: string): string | null {
  const pick = (u: string) => {
    try {
      return new URL(u.replace(/\\\//g, '/'), base).toString();
    } catch {
      return null;
    }
  };
  // StreamWish / Filelions: links = {"hls4": "/stream/…", "hls2": "https://…m3u8"}: the full URL first.
  for (const key of ['hls2', 'hls3', 'hls4', 'hls']) {
    const m = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`).exec(text);
    if (m && /m3u8/.test(m[1])) return pick(m[1]);
  }
  const file = /(?:file|src)\s*:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["']/.exec(text);
  if (file) return pick(file[1]);
  const any = /https?:\/\/[^"'\s<>]+\.(?:m3u8|mp4)(?:\?[^"'\s<>]*)?/.exec(text);
  return any ? pick(any[0]) : null;
}

/** Vidara (vidara.to/e/<code>): its player asks POST /api/stream for the playlist, whose token is
 *  bound to the asking address (the proxy asks from the same one). */
async function vidara(embed: string, timeoutMs: number): Promise<Resolved | null> {
  const u = new URL(embed);
  const code = u.pathname.split('/').filter(Boolean).pop();
  if (!code) return null;
  const res = await fetch(`${u.origin}/api/stream`, {
    method: 'POST',
    headers: { 'User-Agent': UA, Referer: embed, Origin: u.origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ filecode: code, device: 'desktop', codecs: ['h264'] }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { streaming_url?: string; subtitles?: Array<{ file_path?: string; language?: string; type?: number }> | null };
  if (!data.streaming_url || !/^https?:\/\//.test(data.streaming_url)) return null;
  const subtitles = (data.subtitles ?? [])
    .filter((x) => x && x.type === 0 && x.file_path)
    .map((x) => ({ url: new URL(x.file_path!, u.origin).toString(), lang: x.language ?? 'und', label: x.language }));
  return { url: data.streaming_url, format: 'hls', headers: { referer: `${u.origin}/`, origin: u.origin }, ...(subtitles.length ? { subtitles } : {}) };
}

export async function extract(embed: string, referer: string, timeoutMs: number): Promise<Resolved | null> {
  if (/(^|\.)vidara\.[a-z]+$/i.test(new URL(embed).hostname)) return vidara(embed, timeoutMs);
  const res = await fetch(embed, { headers: { 'User-Agent': UA, Referer: referer }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) return null;
  const html = await res.text();
  if (/no longer available|file not found|video not found|has been deleted/i.test(html) && !/m3u8/.test(html)) return null;
  const page = res.url || embed;
  const url = unpack(html).map((t) => firstStream(t, page)).find(Boolean) ?? firstStream(html, page);
  if (!url || /test-videos\.co\.uk|big_buck_bunny/i.test(url)) return null;
  const origin = new URL(page).origin;
  const headers = { referer: origin + '/', origin };
  const hls = /\.m3u8/i.test(url);
  // The page can name a playlist its CDN no longer serves (Filelions' answers 502 or hangs):
  // only one that answers #EXTM3U in time is listed.
  if (hls) {
    const check = await fetch(url, { headers: { 'User-Agent': UA, Referer: headers.referer, Origin: origin }, signal: AbortSignal.timeout(3500) }).catch(() => null);
    const head = check?.ok ? (await check.text().catch(() => '')).slice(0, 7) : '';
    if (head !== '#EXTM3U') return null;
  }
  return { url, format: hls ? 'hls' : undefined, headers };
}
