/**
 * Anikoto (anikototv.bz) plays every episode in megaplay.buzz. Megaplay opens an episode by
 * AniList id: /stream/ani/{anilist}/{episode}/{sub|dub}. The page carries the file id;
 * /stream/getSourcesNew?id= answers JSON with subtitles and `enc`, the master playlist URL
 * AES-CBC encrypted with a key that sits in the player script (e1-player.min.js).
 *
 * The CDN (playlists, MPEG-TS segments under fake .jpg/.js/.webp names, subtitles) answers 403
 * without megaplay's Referer, so everything goes through this provider's /hls route.
 */

import { createDecipheriv } from 'node:crypto';

const BASE = (process.env.MEGAPLAY_URL ?? 'https://megaplay.buzz').replace(/\/+$/, '');
const KEY = process.env.MEGAPLAY_KEY ?? 'i?LMTAx0Q6,:}50U';
const IV = process.env.MEGAPLAY_IV ?? "W0;27ToaUpl_P%'c";
const TIMEOUT_MS = Number(process.env.ANIKOTO_TIMEOUT_MS ?? 6000);
export const USER_AGENT =
  process.env.ANIKOTO_USER_AGENT ??
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';
export const CDN_HEADERS = { 'User-Agent': USER_AGENT, Referer: BASE + '/', Origin: BASE };

export interface MegaplaySource {
  kind: 'sub' | 'dub';
  master: string;
  resolution?: string;
  subtitles: Array<{ url: string; label: string; lang: string }>;
}

const pad = (s: string, n: number) => {
  const b = Buffer.alloc(n);
  Buffer.from(s).copy(b, 0, 0, n);
  return b;
};

export function decryptEnc(enc: string): string {
  const d = createDecipheriv('aes-256-cbc', pad(KEY, 32), pad(IV, 16));
  const buf = Buffer.from(enc.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const json = JSON.parse(Buffer.concat([d.update(buf), d.final()]).toString('utf8')) as { file?: string };
  if (typeof json.file !== 'string') throw new Error('megaplay enc without file');
  return json.file;
}

export async function resolveMegaplay(anilist: number, episode: number, kind: 'sub' | 'dub'): Promise<MegaplaySource | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const pageUrl = `${BASE}/stream/ani/${anilist}/${episode}/${kind}`;
  const page = await fetch(pageUrl, { headers: { 'User-Agent': USER_AGENT, Referer: 'https://anikototv.bz/' }, signal });
  if (!page.ok) throw new Error('megaplay page status ' + page.status);
  const html = await page.text();
  const id = html.match(/id="megaplay-player"[^>]*?data-id="(\d+)"/s)?.[1];
  if (!id) return null; // "Error - MegaPlay": no such episode in this language

  const res = await fetch(`${BASE}/stream/getSourcesNew?id=${id}`, {
    headers: { 'User-Agent': USER_AGENT, 'X-Requested-With': 'XMLHttpRequest', Referer: pageUrl },
    signal,
  });
  if (!res.ok) throw new Error('megaplay sources status ' + res.status);
  const data = (await res.json()) as { enc?: string; tracks?: Array<{ file?: string; label?: string; kind?: string }> };
  if (!data.enc) return null;
  const file = decryptEnc(data.enc);
  const master = kind === 'dub' || kind === 'sub' ? file + (file.includes('?') ? '&' : '?') + 't=' + kind : file;

  const m = await fetch(master, { headers: CDN_HEADERS, signal });
  const text = m.ok ? await m.text() : '';
  if (!text.startsWith('#EXTM3U')) return null;
  let best: [number, number] | null = null;
  for (const r of text.matchAll(/RESOLUTION=(\d+)x(\d+)/g)) {
    const v: [number, number] = [Number(r[1]), Number(r[2])];
    if (!best || v[0] * v[1] > best[0] * best[1]) best = v;
  }
  const subtitles = (data.tracks ?? [])
    .filter((t) => t.kind === 'captions' && typeof t.file === 'string' && /^https:\/\//.test(t.file))
    .map((t) => ({
      url: t.file!,
      label: t.label ?? 'Subtitles',
      // Files are named after the ISO 639-2 code: eng-3.vtt, ara-11.vtt.
      lang: t.file!.match(/\/([a-z]{3})-\d+\.vtt/i)?.[1]?.toLowerCase() ?? (t.label ?? 'und').slice(0, 3).toLowerCase(),
    }));
  return { kind, master, resolution: best ? `${best[0]}x${best[1]}` : undefined, subtitles };
}
