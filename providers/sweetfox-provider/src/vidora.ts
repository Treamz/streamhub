/**
 * SweetFox's "Vidora" player (vidora.ac) reads its streams from stream.hls.lol/mbox: plain JSON,
 * a list of MP4 files on the hakunaymatata CDN per TMDB id (original, English sub/dub for anime,
 * Hindi/Tamil/Telugu dubs). The player solves a proof-of-work first, but /mbox only checks for a
 * browser User-Agent. The MP4 links open from any IP without headers, so nothing is proxied.
 */

const USER_AGENT =
  process.env.SWEETFOX_USER_AGENT ??
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';
const MBOX = (process.env.VIDORA_MBOX_URL ?? 'https://stream.hls.lol/mbox').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.VIDORA_TIMEOUT_MS ?? 6000);

export interface VidoraTrack {
  url: string;
  quality?: string;
  codec?: string;
  lang?: string;
  mode?: string; // original | sub | dub
}

export async function resolveVidora(tmdb: number, season?: number, episode?: number): Promise<VidoraTrack[]> {
  const q = season != null && episode != null
    ? `tmdbId=${tmdb}&type=tv&season=${season}&episode=${episode}`
    : `tmdbId=${tmdb}&type=movie`;
  const res = await fetch(`${MBOX}?${q}`, {
    headers: { 'User-Agent': USER_AGENT, Origin: 'https://vidora.ac', Referer: 'https://vidora.ac/' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error('vidora mbox status ' + res.status);
  const data = (await res.json()) as { tracks?: VidoraTrack[]; message?: string };
  if (!Array.isArray(data.tracks)) {
    if (data.message) throw new Error('vidora mbox refused: ' + data.message.slice(0, 40));
    return [];
  }
  return data.tracks.filter((t) => typeof t.url === 'string' && /^https:\/\//.test(t.url));
}

const rank = (q?: string) => Number(q?.match(/(\d{3,4})p/)?.[1] ?? 0);

/** One track per language and mode, the best quality (h264 before hevc at the same height). */
export function bestPerVoice(tracks: VidoraTrack[]): VidoraTrack[] {
  const best = new Map<string, VidoraTrack>();
  for (const t of tracks) {
    const key = `${t.lang ?? ''}|${t.mode ?? ''}`;
    const cur = best.get(key);
    const better = !cur || rank(t.quality) > rank(cur.quality)
      || (rank(t.quality) === rank(cur.quality) && cur.codec === 'hevc' && t.codec === 'h264');
    if (better) best.set(key, t);
  }
  return [...best.values()];
}
