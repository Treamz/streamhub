import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * SweetFox's "vsembed" player (vsembed.ru → vidsrc).
 *
 * Chain, as the player runs it:
 *   1. vsembed.ru/vs_src.php → the inner player page (another domain) with a short `vs` token.
 *   2. That page's CFG.playerUrl → the player page, whose CONFIG carries an `apiToken`.
 *      The token is single-use and bound to the requester's /24.
 *   3. data.vidsrc.sh/api.php?…&stream_urls&api_token= (on the pool host the metadata call names).
 *      `stream_urls` comes encrypted (ChaCha20). `vs.wasm_url` is a small WASM decryptor that
 *      changes every 5 minutes. It imports nothing, so running it has no access to the host.
 *   4. {stream host}/generate.php?api_token= → a segment token (JWT, 4 h, bound to this /24).
 *      It goes on every playlist and segment as ?token=.
 *
 * The token is bound to this server's IP range, and segments are JPEG files with the video
 * appended (the player cuts the picture off). So playlists and segments both go through this
 * provider's /vs route: it stamps the token, rewrites the playlists and cuts the picture.
 * Stream hosts change all the time, so /vs only opens URLs it signed itself.
 */

const USER_AGENT =
  process.env.SWEETFOX_USER_AGENT ??
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';
const EMBED = (process.env.VSEMBED_URL ?? 'https://vsembed.ru').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.VSEMBED_TIMEOUT_MS ?? 6500);
const SECRET = process.env.SWEETFOX_SECRET || randomBytes(32).toString('hex');

export interface VidsrcStream {
  url: string; // master playlist with ?token=
  resolution?: string;
  fileName?: string;
}

export interface VidsrcResult {
  title?: string;
  fileName?: string;
  streams: VidsrcStream[];
}

async function get(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<{ status: number; text: string }> {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, ...headers }, signal });
  return { status: res.status, text: await res.text() };
}

function jsonAfter(text: string, marker: RegExp): any {
  const m = text.match(marker);
  if (!m) throw new Error('vsembed page changed: ' + marker.source);
  return JSON.parse(m[1]);
}

const wasmCache = new Map<string, Promise<WebAssembly.Module>>();

async function decryptUrls(encrypted: string, vs: { w?: unknown; wasm?: string; wasm_url?: string }, signal: AbortSignal): Promise<string[]> {
  const key = String(vs.w ?? vs.wasm_url ?? '');
  let mod = wasmCache.get(key);
  if (!mod) {
    mod = (async () => {
      const bytes = vs.wasm
        ? Buffer.from(vs.wasm, 'base64')
        : Buffer.from(await (await fetch(vs.wasm_url!, { signal })).arrayBuffer());
      return WebAssembly.compile(bytes);
    })();
    wasmCache.set(key, mod);
    if (wasmCache.size > 20) wasmCache.delete(wasmCache.keys().next().value!);
  }
  const instance = await WebAssembly.instantiate(await mod, {});
  const ex = instance.exports as { alloc(n: number): number; decrypt(p: number, n: number): number; memory: WebAssembly.Memory };
  const enc = Buffer.from(encrypted, 'base64');
  const ptr = ex.alloc(enc.length);
  new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
  const n = ex.decrypt(ptr, enc.length);
  return new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ptr + 12, n)).split('\n').filter(Boolean);
}

/** Cheap availability check: the metadata API answers 404 for titles it has not got. */
function metaUrl(tmdb: number, season?: number, episode?: number): string {
  return season != null && episode != null
    ? `https://data.vidsrc.sh/api.php?type=tv&tmdb=${tmdb}&season=${season}&episode=${episode}`
    : `https://data.vidsrc.sh/api.php?type=movie&tmdb=${tmdb}`;
}

export async function resolveVidsrc(tmdb: number, season?: number, episode?: number): Promise<VidsrcResult | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const tv = season != null && episode != null;
  const path = tv ? `tv/${tmdb}/${season}/${episode}` : `movie/${tmdb}`;
  const query = tv ? `type=tv&id=${tmdb}&season=${season}&episode=${episode}` : `type=movie&id=${tmdb}`;

  // The metadata call names the pool host and tells whether the title exists at all.
  const metaP = get(metaUrl(tmdb, season, episode), {}, signal).then((r) => JSON.parse(r.text));

  const src = JSON.parse((await get(`${EMBED}/vs_src.php?${query}`, { Referer: `${EMBED}/embed/${path}` }, signal)).text).src as string;
  if (!src) return null;
  const origin = new URL(src).origin;
  const inner = await get(src, { Referer: EMBED + '/' }, signal);
  const cfg = jsonAfter(inner.text, /window\.CFG = (\{.*?\});/);
  if (!cfg.playerUrl) return null;
  const player = await get(origin + cfg.playerUrl, { Referer: src }, signal);
  const C = jsonAfter(player.text, /window\.CONFIG = (\{.*?\});/);
  if (!C.apiToken) throw new Error('vsembed asks for a captcha');

  const meta = await metaP;
  if (String(meta?.status_code) !== '200' || !meta?.data) return null;

  let api: string = C.api || `${C.streamBase}&season=${season}&episode=${episode}&stream_urls`;
  api += '&api_token=' + encodeURIComponent(C.apiToken);
  const host = meta.data.stream_urls_api_host;
  if (host && /^[a-z0-9.-]+$/i.test(host)) api = api.replace(/^https:\/\/[^/]+/, 'https://' + host);

  const answer = JSON.parse((await get(api, { Referer: origin + '/', Origin: origin }, signal)).text);
  if (String(answer?.status_code) !== '200') throw new Error('vidsrc stream api ' + answer?.status_code);
  let urls: string[] = answer.data?.stream_urls ?? [];
  if (typeof urls === 'string') urls = await decryptUrls(urls, answer.vs ?? {}, signal);
  if (!Array.isArray(urls) || !urls.length) return null;

  const genToken = answer.data?.gen_token || C.apiToken;
  const tokens = new Map<string, Promise<string>>();
  const tokenFor = (streamOrigin: string) => {
    if (!tokens.has(streamOrigin)) {
      tokens.set(streamOrigin, get(`${streamOrigin}/generate.php?api_token=${encodeURIComponent(genToken)}`, { Origin: origin, Referer: origin + '/' }, signal)
        .then((r) => parseToken(r.text)));
    }
    return tokens.get(streamOrigin)!;
  };

  const streams: VidsrcStream[] = [];
  for (const raw of urls.slice(0, 3)) {
    try {
      const u = new URL(raw);
      const tk = await tokenFor(u.origin);
      if (!tk) continue;
      u.searchParams.set('token', tk);
      const master = await get(u.toString(), {}, signal);
      if (master.status !== 200 || !master.text.startsWith('#EXTM3U')) continue;
      streams.push({ url: u.toString(), resolution: bestResolution(master.text), fileName: meta.data.file_name });
    } catch {
      /* next server */
    }
  }
  return { title: meta.data.title, fileName: meta.data.file_name, streams };
}

function parseToken(text: string): string {
  const t = String(text ?? '').trim();
  if (t.startsWith('{') || t.startsWith('"')) {
    try {
      const j = JSON.parse(t);
      return typeof j === 'string' ? j : j.token || j.data || j.string || j.result || '';
    } catch {
      return '';
    }
  }
  return t;
}

function bestResolution(master: string): string | undefined {
  let best: [number, number] | null = null;
  for (const m of master.matchAll(/RESOLUTION=(\d+)x(\d+)/g)) {
    const r: [number, number] = [Number(m[1]), Number(m[2])];
    if (!best || r[0] * r[1] > best[0] * best[1]) best = r;
  }
  return best ? `${best[0]}x${best[1]}` : undefined;
}

/* ---------- /vs proxy ---------- */

export function sign(url: string): string {
  return createHmac('sha256', SECRET).update(url).digest('base64url').slice(0, 22);
}

export function signedOk(url: string, sig: string): boolean {
  const want = Buffer.from(sign(url));
  const got = Buffer.from(String(sig ?? ''));
  return want.length === got.length && timingSafeEqual(want, got);
}

export function proxied(publicUrl: string, url: string): string {
  return `${publicUrl}/vs?u=${encodeURIComponent(url)}&s=${sign(url)}`;
}

const STATICP_RE = /\/staticp\/([0-9a-f]{32})\/[0-9a-f]{32}\/[A-Za-z0-9_-]{22}-([0-9a-f]{1,10})\.jpg(?:$|\?|#)/;

/** Bytes of the JPEG put in front of a segment, as the player computes them. */
export function photoBytes(url: string): number {
  const m = STATICP_RE.exec(url);
  if (!m) return 0;
  const b = parseInt(m[2], 16) - parseInt(m[1].slice(0, 7), 16);
  return b > 0 && b < 50_000_000 ? b : 0;
}

/** Every URI in a playlist carries the token and goes through /vs again. */
export function rewritePlaylist(text: string, base: string, publicUrl: string): string {
  const token = new URL(base).searchParams.get('token') ?? '';
  const wrap = (ref: string) => {
    try {
      const abs = new URL(ref, base);
      if (token && !abs.searchParams.has('token')) abs.searchParams.set('token', token);
      return proxied(publicUrl, abs.toString());
    } catch {
      return ref;
    }
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_m, ref) => `URI="${wrap(ref)}"`);
      return wrap(t);
    })
    .join('\n');
}

export async function fetchUpstream(url: string): Promise<Response> {
  return fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(20000) });
}
