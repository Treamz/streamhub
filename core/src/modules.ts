/**
 * Provider calls, for built-in providers (PROVIDERS) and for user modules (addresses a user
 * typed on the settings page).
 *
 * A user module is any server that speaks the provider API (`POST /query`, optional
 * `GET /catalogs`, `POST /catalog`, `POST /meta`), at `http(s)://host[:port][/path]`, with an
 * optional key sent as `Authorization: Bearer <key>`. Its catalog and source ids are namespaced
 * (`u1a2b3c~id`) so they never clash with the built-in ones or with another module's.
 *
 * Calls to user addresses go through `userFetch`: only public addresses (the name is resolved
 * and every address checked, at connect time, so a name cannot be pointed inside later), no
 * redirects, 8 s, 5 MB. Otherwise anyone could reach this server's internal network through it.
 */

import { createHash } from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

export interface Target {
  /** The /query URL. */
  endpoint: string;
  /** The URL without /query. */
  base: string;
  key?: string;
  /** Namespace of a user module ("u1a2b3c"); unset for built-in providers. */
  ns?: string;
}

export interface ModuleRef {
  url: string;
  key?: string;
}

export const MAX_MODULES = 5;
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOW_PRIVATE = process.env.MODULES_ALLOW_PRIVATE === '1';

/** PROVIDERS entry: `url` or `url#key` (the fragment is never sent anywhere). */
export function parseBuiltin(entry: string): Target {
  const [endpoint, key] = entry.split('#');
  return { endpoint, base: baseOf(endpoint), key: key || undefined };
}

export function baseOf(endpoint: string): string {
  return endpoint.replace(/\/query\/?$/, '').replace(/\/+$/, '');
}

/** A user module's address as typed → its Target, or an error message. */
export function moduleTarget(ref: ModuleRef): Target {
  let url: URL;
  try {
    url = new URL(ref.url.trim());
  } catch {
    throw new Error('not a URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('only http and https');
  if (url.username || url.password) throw new Error('no user:password in the URL; use the key field');
  url.hash = '';
  url.search = '';
  const base = baseOf(url.toString());
  const ns = 'u' + createHash('sha1').update(base).digest('hex').slice(0, 6);
  return { endpoint: `${base}/query`, base, key: ref.key?.trim() || undefined, ns };
}

export function moduleTargets(refs: ModuleRef[] | undefined): Target[] {
  const out: Target[] = [];
  for (const ref of (refs ?? []).slice(0, MAX_MODULES)) {
    try {
      const t = moduleTarget(ref);
      if (!out.some((x) => x.ns === t.ns)) out.push(t);
    } catch {
      /* skipped: the settings page checks addresses before saving them */
    }
  }
  return out;
}

/* ---------- address checks ---------- */

function v4Private(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return v4Private(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return v4Private(mapped[1]);
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6) || v6.startsWith('64:ff9b:');
}

const lookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err, '', 4);
    const list = addresses as dns.LookupAddress[];
    if (!list.length || (!ALLOW_PRIVATE && list.some((a) => isPrivateAddress(a.address)))) {
      return callback(Object.assign(new Error(`${hostname} resolves to a private address`), { code: 'EBLOCKED' }), '', 4);
    }
    if ((options as dns.LookupOptions).all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

const userAgent = new Agent({ connect: { lookup, timeout: 5000 }, headersTimeout: 8000, bodyTimeout: 8000 });

function checkHost(url: string) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  if (ALLOW_PRIVATE) return;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new Error(`${host} is not a public address`);
  }
  // An IP literal is connected to without a lookup, so it is checked here.
  if (net.isIP(host) && isPrivateAddress(host)) throw new Error(`${host} is not a public address`);
}

/* ---------- calls ---------- */

export class CallError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** GET (no body) or POST JSON to `{target.base}{path}`, with the target's key; JSON back. */
export async function callTarget<T>(target: Target, path: string, body?: unknown, timeoutMs = 20000): Promise<T> {
  const url = path === '/query' ? target.endpoint : `${target.base}${path}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (target.key) headers.Authorization = `Bearer ${target.key}`;
  const init = { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) };

  if (!target.ns) {
    const res = await fetch(url, init);
    if (!res.ok) throw new CallError(`${url} responded with ${res.status}`, res.status);
    return (await res.json()) as T;
  }

  checkHost(url);
  let res: Awaited<ReturnType<typeof undiciFetch>>;
  try {
    res = await undiciFetch(url, { ...init, dispatcher: userAgent, redirect: 'manual' });
  } catch (err) {
    // undici says "fetch failed"; the reason (blocked, not found, refused, timed out) is in `cause`.
    const cause = (err as { cause?: { message?: string } }).cause;
    throw new CallError(cause?.message ?? (err as Error).message);
  }
  if (res.status >= 300 && res.status < 400) throw new CallError(`${url} redirects; give the final address`, res.status);
  if (!res.ok) throw new CallError(`${url} responded with ${res.status}`, res.status);
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > MAX_BYTES) throw new CallError(`${url}: answer too large`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += (chunk as Uint8Array).byteLength;
    if (size > MAX_BYTES) throw new CallError(`${url}: answer too large`);
    chunks.push(chunk as Uint8Array);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
  } catch {
    throw new CallError(`${url}: not JSON`);
  }
}

/* ---------- namespacing ---------- */

export const nsId = (ns: string | undefined, id: string) => (ns ? `${ns}~${id}` : id);

/** `u1a2b3c~id` → ["u1a2b3c", "id"]; a built-in id → [undefined, id]. */
export function splitNs(id: string): [string | undefined, string] {
  const m = id.match(/^(u[0-9a-f]{6})~(.*)$/s);
  return m ? [m[1], m[2]] : [undefined, id];
}
