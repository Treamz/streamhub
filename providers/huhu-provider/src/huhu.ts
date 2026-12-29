/**
 * HUHU.TO speaks its own addon protocol ("mhub", `/mhub-addon.json`, spec 2). Its film and
 * series addon (`{HUHU_URL}/vod`) has two resources:
 *
 *   GET  /vod/source/video/imdb:tt1375666.json         films
 *   GET  /vod/source/video/imdb:tt0903747:1:1.json     episodes (season, episode)
 *     -> { sources: [{ url: "https://voe.sx/e/…", name: "Server C1", quality?, languages: ["de"] }] }
 *
 *   GET  /vod/resolve?url=<file-host page>
 *     -> { url, format?: "hls", headers?: { referer }, subtitles? }   done
 *     -> { clientFetch: { id, url, method, headers, body? } }         "fetch this page for me"
 *   POST /vod/client-fetch { id, status, url, headers, body, encoding: "utf-8" | "base64" }
 *     -> the next step (another clientFetch, or the result)
 *
 * The client-fetch hops are meant for the viewer's device; here the provider makes them, so
 * hosts that refuse datacenter addresses (dood.to's playmogo, supervideo: 403) don't resolve.
 */

export const HUHU_URL = (process.env.HUHU_URL ?? 'https://huhu.to').replace(/\/+$/, '');
const VOD = `${HUHU_URL}/vod`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface HuhuSource {
  url: string;
  name?: string;
  quality?: string;
  languages?: string[];
}

export interface Resolved {
  url: string;
  format?: string;
  headers?: Record<string, string>;
  subtitles?: Array<{ url: string; lang?: string; language?: string; label?: string; name?: string }>;
}

async function json<T>(url: string, init: RequestInit, timeoutMs: number): Promise<T | null> {
  const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, Accept: 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(timeoutMs) });
  if (res.status === 404 || res.status === 204) return null;
  if (!res.ok) throw new Error(`huhu ${new URL(url).pathname} status ${res.status}`);
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : null;
}

export async function sources(imdb: string, season?: number, episode?: number): Promise<HuhuSource[]> {
  const id = season != null && episode != null ? `imdb:${imdb}:${season}:${episode}` : `imdb:${imdb}`;
  const data = await json<{ sources?: HuhuSource[] }>(`${VOD}/source/video/${id}.json`, {}, 6000);
  return (data?.sources ?? []).filter((s) => s && typeof s.url === 'string' && /^https?:\/\//.test(s.url));
}

interface ClientFetch {
  id: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  redirect?: RequestRedirect;
}

async function clientFetch(cf: ClientFetch, deadline: number): Promise<unknown> {
  const left = () => Math.max(500, deadline - Date.now());
  const page = await fetch(cf.url, {
    method: cf.method || 'GET',
    headers: cf.headers,
    body: cf.body,
    redirect: cf.redirect || 'follow',
    signal: AbortSignal.timeout(left()),
  });
  const type = page.headers.get('content-type') ?? '';
  const text = /text\/|json|xml|javascript/.test(type);
  const body = text ? await page.text() : Buffer.from(await page.arrayBuffer()).toString('base64');
  const headers: Record<string, string> = {};
  page.headers.forEach((v, k) => {
    headers[k] = v;
  });
  return json(
    `${VOD}/client-fetch`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: cf.id, status: page.status, url: page.url || cf.url, headers, body, encoding: text ? 'utf-8' : 'base64' }),
    },
    left(),
  );
}

/** A file-host page -> its stream, or null when HUHU.TO can't get one. */
export async function resolve(url: string, timeoutMs: number): Promise<Resolved | null> {
  const deadline = Date.now() + timeoutMs;
  let step = (await json<any>(`${VOD}/resolve?url=${encodeURIComponent(url)}`, {}, timeoutMs)) as any;
  for (let hop = 0; step && step.clientFetch && hop < 32; hop++) {
    if (Date.now() > deadline) throw new Error('resolve timeout');
    step = await clientFetch(step.clientFetch as ClientFetch, deadline);
  }
  if (!step || typeof step.url !== 'string' || !/^https?:\/\//.test(step.url)) return null;
  return step as Resolved;
}
