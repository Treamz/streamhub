/**
 * Cinejoy (cinejoy.pk) asks its API, api2.wing.st, for streams through an encrypted envelope
 * ("lumen-gate-v2"):
 *
 * 1. /crush.wasm exports seal_request(msg, msgLen, seed, seedLen, out, outCap). The message is
 *    JSON {path: "/{Server}/movie" | "/{Server}/series", payload: {tmdb, season?, episode?}},
 *    the seed 44 random bytes. The output is responseKey (32) | keyId (1) | ephemeral public
 *    key (65) | body.
 * 2. POST /g with the body (text/plain). The answer is iv (12) | AES-256-GCM ciphertext+tag (16),
 *    key = responseKey, AAD = "lumen-gate-v2" | 0 | 2 | keyId | ephemeral key.
 * 3. The plaintext is {status, data: {stream: [{type: "hls", playlist, captions[]}]}}.
 *
 * The WASM imports nothing and runs in Node. A 404 from /g means the key moved on: the WASM is
 * fetched again and the call repeated once, as the site does.
 */

import { webcrypto } from 'node:crypto';

const API = (process.env.CINEJOY_API_URL ?? 'https://api2.wing.st').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.CINEJOY_TIMEOUT_MS ?? 5000);
const WASM_TTL_MS = 3600_000;
export const USER_AGENT =
  process.env.CINEJOY_USER_AGENT ??
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';
export const SITE_HEADERS = { 'User-Agent': USER_AGENT, Origin: 'https://cinejoy.pk', Referer: 'https://cinejoy.pk/' };

const AAD_TAG = new TextEncoder().encode('lumen-gate-v2');

interface Crush {
  memory: WebAssembly.Memory;
  alloc(n: number): number;
  dealloc(p: number, n: number): void;
  seal_request(a: number, al: number, b: number, bl: number, out: number, cap: number): number;
}

let crush: { at: number; ex: Promise<Crush> } | null = null;

function loadCrush(fresh = false): Promise<Crush> {
  if (!fresh && crush && Date.now() - crush.at < WASM_TTL_MS) return crush.ex;
  const ex = (async () => {
    const res = await fetch(`${API}/crush.wasm`, { headers: SITE_HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error('crush.wasm status ' + res.status);
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
    const e = instance.exports as unknown as Crush;
    if (typeof e.seal_request !== 'function' || !(e.memory instanceof WebAssembly.Memory)) throw new Error('crush.wasm changed');
    return e;
  })();
  crush = { at: Date.now(), ex };
  ex.catch(() => { if (crush?.ex === ex) crush = null; });
  return ex;
}

function seal(w: Crush, path: string, payload: unknown) {
  const msg = new TextEncoder().encode(JSON.stringify({ path, payload }));
  const seed = webcrypto.getRandomValues(new Uint8Array(44));
  const cap = msg.length + 512;
  const a = w.alloc(msg.length), b = w.alloc(seed.length), out = w.alloc(cap);
  try {
    let mem = new Uint8Array(w.memory.buffer);
    mem.set(msg, a);
    mem.set(seed, b);
    const n = w.seal_request(a, msg.length, b, seed.length, out, cap);
    if (n <= 98 || n > cap) throw new Error('seal_request failed (' + n + ')');
    mem = new Uint8Array(w.memory.buffer);
    const s = mem.slice(out, out + n);
    return { key: s.slice(0, 32), keyId: s[32], eph: s.slice(33, 98), body: s.slice(98) };
  } finally {
    w.dealloc(a, msg.length);
    w.dealloc(b, seed.length);
    w.dealloc(out, cap);
  }
}

class HttpError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function once(w: Crush, path: string, payload: unknown): Promise<any> {
  const s = seal(w, path, payload);
  const res = await fetch(`${API}/g`, {
    method: 'POST',
    headers: { ...SITE_HEADERS, 'Content-Type': 'text/plain;charset=UTF-8' },
    body: s.body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError('cinejoy /g status ' + res.status, res.status);
  const d = new Uint8Array(await res.arrayBuffer());
  if (d.length < 28) throw new Error('cinejoy answer too short');
  const aad = new Uint8Array(AAD_TAG.length + 3 + s.eph.length);
  aad.set(AAD_TAG);
  aad.set([0, 2, s.keyId], AAD_TAG.length);
  aad.set(s.eph, AAD_TAG.length + 3);
  const key = await webcrypto.subtle.importKey('raw', s.key, 'AES-GCM', false, ['decrypt']);
  const plain = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: d.subarray(0, 12), additionalData: aad, tagLength: 128 }, key, d.subarray(12));
  return JSON.parse(new TextDecoder().decode(plain));
}

export async function lumen(path: string, payload: unknown): Promise<any> {
  try {
    return await once(await loadCrush(), path, payload);
  } catch (err) {
    if (!(err instanceof HttpError) || err.status !== 404) throw err;
    return once(await loadCrush(true), path, payload);
  }
}

export interface ServerInfo { name: string; status: string; '4k'?: boolean }
let servers: { at: number; list: ServerInfo[] } | null = null;

/** The site's server list with their status; cached for 10 minutes. */
export async function serverList(fallback: string[]): Promise<ServerInfo[]> {
  if (servers && Date.now() - servers.at < 600_000) return servers.list;
  try {
    const res = await fetch(`${API}/servers`, { headers: SITE_HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const data = (await res.json()) as { servers?: ServerInfo[] };
    if (Array.isArray(data.servers) && data.servers.length) {
      servers = { at: Date.now(), list: data.servers };
      return data.servers;
    }
  } catch {
    /* fall back below */
  }
  return fallback.map((name) => ({ name, status: 'ok' }));
}

export interface CinejoyStream {
  playlist: string;
  captions: Array<{ url: string; language?: string }>;
}

export async function resolveServer(server: string, tmdb: number, season?: number, episode?: number): Promise<CinejoyStream | null> {
  const series = season != null && episode != null;
  const answer = await lumen(`/${server}/${series ? 'series' : 'movie'}`, series
    ? { tmdb: String(tmdb), season: String(season), episode: String(episode) }
    : { tmdb: String(tmdb) });
  const s = (answer?.data?.stream ?? []).find((x: any) => x && x.type === 'hls' && typeof x.playlist === 'string');
  if (!s || !/^https:\/\//.test(s.playlist)) return null;
  return {
    playlist: s.playlist,
    captions: (s.captions ?? [])
      .filter((c: any) => typeof c?.url === 'string' && /^https:\/\//.test(c.url))
      .map((c: any) => ({ url: c.url, language: c.language })),
  };
}
