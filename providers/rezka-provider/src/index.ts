import Fastify from 'fastify';
import { timingSafeEqual as keyEqual } from 'node:crypto';
import fetch from 'node-fetch';
import { load } from 'cheerio';

interface QueryRequest {
  query?: string;
  imdb?: string;
  type?: 'movie' | 'series' | 'any';
  season?: number;
  episode?: number;
  year?: number;
  limit?: number;
  href?: string; // direct rezka URL (optional)
}

interface Stream {
  id: string;
  title?: string;
  url: string;
  quality?: string;
  source?: string;
  subtitles?: { url: string; lang?: string; label?: string }[];
}

interface Item {
  id: string;
  title: string;
  type: 'movie' | 'series';
  year?: number;
  imdb?: string;
  overview?: string;
  poster?: string;
  streams?: Stream[];
}

const PORT = Number(process.env.PORT ?? 4100);
const BASE_URL = (process.env.REZKA_BASE_URL ?? 'https://rezkaproxy.treamz.me').replace(/\/+$/, '');
const USER_AGENT =
  process.env.REZKA_USER_AGENT ??
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const COOKIE = process.env.REZKA_COOKIE ?? '';
const PROXY = process.env.REZKA_PROXY; // e.g. socks5://user:pass@host:1080
// Rezka's CDN links only open from the IP that fetched the page, so clients get them through
// this provider's /hls route. REZKA_PUBLIC_URL is where clients reach it (e.g.
// https://streamhub.example/rezka); unset, the raw CDN links are returned.
const PUBLIC_URL = (process.env.REZKA_PUBLIC_URL ?? '').replace(/\/+$/, '');
const PROXY_HOSTS = new RegExp(process.env.REZKA_PROXY_HOSTS ?? '(^|\\.)voidboost\\.[a-z]+$', 'i');

let proxyAgent: any = undefined;
async function getProxyAgent(log: any) {
  if (proxyAgent !== undefined) return proxyAgent;
  if (!PROXY) {
    proxyAgent = null;
    return proxyAgent;
  }
  try {
    const { SocksProxyAgent } = await import('socks-proxy-agent');
    proxyAgent = new SocksProxyAgent(PROXY);
    log?.info({ PROXY }, 'rezka proxy enabled');
  } catch (err) {
    proxyAgent = null;
    log?.warn({ err, PROXY }, 'rezka proxy init failed');
  }
  return proxyAgent;
}

async function fetchWithProxy(url: string, opts: any, log: any) {
  const agent = await getProxyAgent(log);
  const merged = agent ? { ...opts, agent } : opts;
  return fetch(url, merged);
}

const fastify = Fastify({ logger: true });

// PROVIDER_KEY: when set, the Core routes answer only with `Authorization: Bearer <key>`, so a
// module on its own server is not open to everyone. Health and the signed media routes stay open.
const PROVIDER_KEY = process.env.PROVIDER_KEY ?? '';
const KEYED_ROUTES = new Set(['/query', '/catalogs', '/catalog', '/meta']);
fastify.addHook('onRequest', async (request, reply) => {
  if (!PROVIDER_KEY || !KEYED_ROUTES.has(request.url.split('?')[0])) return;
  const got = Buffer.from(String(request.headers.authorization ?? ''));
  const want = Buffer.from(`Bearer ${PROVIDER_KEY}`);
  if (got.length !== want.length || !keyEqual(got, want)) return reply.code(401).send({ error: 'unauthorized' });
});

fastify.get('/health', async () => ({ status: 'ok' }));

// Capabilities for Core: no catalogs, one source users can switch on or off.
fastify.get('/catalogs', async () => ({
  catalogs: [],
  provider: { id: 'rezka', name: 'HDRezka' },
  sources: [{ id: 'rezka', name: 'HDRezka', description: 'Фильмы и сериалы, русская озвучка' }],
}));

function viaProxy(url: string): string {
  return PUBLIC_URL ? `${PUBLIC_URL}/hls?u=${encodeURIComponent(url)}` : url;
}

function rewritePlaylist(text: string, base: string): string {
  const wrap = (ref: string) => {
    try {
      return viaProxy(new URL(ref, base).toString());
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

fastify.get<{ Querystring: { u?: string } }>('/hls', async (request, reply) => {
  const target = request.query.u ?? '';
  let host = '';
  try {
    host = new URL(target).hostname;
  } catch {
    /* rejected below */
  }
  if (!host || !PROXY_HOSTS.test(host)) return reply.code(403).send('host not allowed');

  const range = request.headers.range;
  const upstream = await fetchWithProxy(
    target,
    { headers: { 'User-Agent': USER_AGENT, ...(range ? { Range: range } : {}) } },
    request.log,
  );
  const type = upstream.headers.get('content-type') ?? '';
  reply.header('Access-Control-Allow-Origin', '*');
  if (/mpegurl/i.test(type) || /\.m3u8(\?|$)/i.test(upstream.url)) {
    const text = await upstream.text();
    return reply
      .code(upstream.status)
      .type('application/vnd.apple.mpegurl')
      .header('Cache-Control', 'no-store')
      .send(upstream.ok ? rewritePlaylist(text, upstream.url) : text);
  }
  for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const value = upstream.headers.get(name);
    if (value) reply.header(name, value);
  }
  return reply.code(upstream.status).send(upstream.body);
});

fastify.post<{ Body: QueryRequest }>('/query', async (request, reply) => {
  const { query, imdb, limit = 10, href, type: wantedType, season, episode } = request.body ?? {};
  let { year } = request.body ?? {};
  const normalizedHref = href ?? (imdb && imdb.startsWith('http') ? imdb : undefined);
  let normalizedQuery = query;
  // Rezka does not index IMDb ids, so an IMDb-only request (all Stremio sends) is turned
  // into the title and year Cinemeta knows it by.
  if (!normalizedQuery && imdb && /^tt\d+$/.test(imdb)) {
    const meta = await cinemetaTitle(imdb, wantedType);
    if (meta) {
      normalizedQuery = meta.title;
      year ??= meta.year;
    }
  }

  if (!normalizedQuery && !normalizedHref) {
    reply.code(400);
    return imdb ? { items: [], streams: [] } : { error: 'Provide query or imdb or href for rezka search' };
  }

  try {
    const items: Item[] = [];

    if (normalizedHref) {
      const detail = await scrapeDetail(normalizedHref, season, episode);
      if (detail) items.push(detail);
    }

    if (normalizedQuery) {
      // /index.php?do=search sits behind an anti-bot page; /search/ does not.
      const searchUrl = `${BASE_URL}/search/?do=search&subaction=search&q=${encodeURIComponent(normalizedQuery)}`;
      const response = await fetchWithProxy(
        searchUrl,
        {
          headers: {
            'User-Agent': USER_AGENT,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'ru,en;q=0.9',
            'Cache-Control': 'no-cache',
            ...(COOKIE ? { Cookie: COOKIE } : {}),
          },
        },
        request.log,
      );
      if (!response.ok) throw new Error(`Search failed with ${response.status}`);
      const html = await response.text();
      request.log.info({ searchUrl, status: response.status, len: html.length }, 'rezka search fetched');
      const $ = load(html);

      $('.b-content__inline_item').each((_, el) => {
        if (items.length >= limit) return false;
        const $el = $(el);
        // Markup: .b-content__inline_item-link > a (title) + div ("2001, Великобритания, Фэнтези");
        // .cat carries the kind ("films", "series", "cartoons", "animation") and its label.
        const title = $el.find('.b-content__inline_item-link a').first().text().trim();
        const url = $el.attr('data-url') ?? $el.find('a').attr('href');
        const poster = $el.find('img').attr('src');
        const cat = $el.find('.cat');
        const catText = `${cat.attr('class') ?? ''} ${cat.text()}`.toLowerCase();
        const year = Number($el.find('.b-content__inline_item-link div').first().text().match(/(19|20)\d{2}/)?.[0]);

        const type: Item['type'] = /series|сериал/.test(catText) ? 'series' : 'movie';
        const id = url ?? title;

        items.push({
          id,
          title,
          type,
          year: Number.isNaN(year) ? undefined : year,
          poster,
          streams: [],
        });
      });
    }

    if (!items.length) {
      request.log.warn({ query, href }, 'rezka search returned 0 items');
    }

    // Keep the rows that fit the card (year off by at most one, same kind when it is known),
    // then fetch streams for the best of them.
    const typed = wantedType === 'movie' || wantedType === 'series' ? items.filter((i) => i.type === wantedType) : items;
    const pool = typed.length ? typed : items;
    const filteredItems = year ? pool.filter((i) => !i.year || Math.abs(i.year - year!) <= 1) : pool;
    const target = filteredItems[0];
    if (target && target.id.startsWith('http')) {
      try {
        const detail = await scrapeDetail(target.id, season, episode);
        if (detail?.streams?.length) target.streams = detail.streams;
      } catch (e) {
        request.log.warn({ err: e }, 'Failed to enrich first item with streams');
      }
    }

    const streams = target?.streams ?? [];
    return { items: filteredItems, streams };
  } catch (error) {
    request.log.error({ err: error }, 'Rezka search failed');
    reply.code(502);
    return { error: (error as Error).message };
  }
});

async function cinemetaTitle(imdb: string, type?: string): Promise<{ title: string; year?: number } | null> {
  const kinds = type === 'movie' ? ['movie'] : type === 'series' ? ['series'] : ['movie', 'series'];
  for (const kind of kinds) {
    try {
      const res = await fetch(`https://v3-cinemeta.strem.io/meta/${kind}/${imdb}.json`, { signal: AbortSignal.timeout(4000) } as any);
      if (!res.ok) continue;
      const data = (await res.json()) as { meta?: { name?: string; year?: string; releaseInfo?: string } };
      const name = data.meta?.name;
      if (!name) continue;
      const y = Number(String(data.meta?.year ?? data.meta?.releaseInfo ?? '').match(/(19|20)\d{2}/)?.[0]);
      return { title: name, year: Number.isFinite(y) && y > 0 ? y : undefined };
    } catch {
      /* try the next kind */
    }
  }
  return null;
}

async function scrapeDetail(url: string, season?: number, episode?: number): Promise<Item | null> {
  const response = await fetchWithProxy(
    url,
    {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'ru,en;q=0.9',
        'Cache-Control': 'no-cache',
        ...(COOKIE ? { Cookie: COOKIE } : {}),
      },
    },
    fastify.log,
  );
  if (!response.ok) throw new Error(`Detail fetch failed ${response.status}`);
  const html = await response.text();
  const $ = load(html);

  const title = $('.b-post__title').text().trim() || $('meta[property="og:title"]').attr('content') || url;
  const poster = $('.b-sidecover img').attr('src') || $('meta[property="og:image"]').attr('content');
  const typeText = $('.b-post__info').text().toLowerCase();
  const type: Item['type'] = typeText.includes('сериал') ? 'series' : 'movie';
  const year = Number($('.b-post__info span[itemprop="dateCreated"]').text()) || undefined;

  let streams = extractStreamsFromHtml(html);
  // A series page carries the default translator's first episode; any other episode comes
  // from the player's own AJAX call.
  const series = html.match(/initCDNSeriesEvents\((\d+),\s*(\d+)/);
  const movie = html.match(/initCDNMoviesEvents\((\d+),\s*(\d+)/);
  const translators = parseTranslators($);
  const defaultId = (series ?? movie)?.[2];
  const premiumDefault = Boolean(defaultId && translators.find((t) => t.id === defaultId)?.premium);
  if (series && (season || episode || premiumDefault)) {
    const episodeStreams = await fetchEpisode(url, series[1], series[2], season || 1, episode || 1);
    if (episodeStreams) streams = episodeStreams;
  }

  // Premium voices (and, for some titles, every quality of the default voice) play a
  // one-minute "go Premium" clip instead of the video. Free voices are tried in page order.
  if (premiumDefault || (streams.length && (await isPremiumStub(streams)))) {
    const id = (series ?? movie)?.[1];
    const free = translators.filter((t) => !t.premium && t.id !== defaultId);
    let picked: Stream[] = [];
    for (const t of id ? free.slice(0, 4) : []) {
      const next = series
        ? await fetchEpisode(url, id!, t.id, season || 1, episode || 1)
        : await fetchMovie(url, id!, t);
      if (next?.length && !(await isPremiumStub(next))) {
        picked = next.map((x) => ({ ...x, title: `${x.title} · ${t.name}` }));
        break;
      }
    }
    if (!picked.length) fastify.log.warn({ url, premiumDefault }, 'rezka: only premium streams');
    streams = picked;
  }
  for (const x of streams) delete (x as Stream & { raw?: string }).raw;
  if (!streams.length) {
    fastify.log.warn({ url }, 'rezka detail: no streams parsed (file subtitle missing?)');
  }

  return {
    id: url,
    title,
    type,
    year: Number.isNaN(year) ? undefined : year,
    poster,
    streams,
  };
}

interface Translator { id: string; name: string; premium: boolean; camrip: string; ads: string; director: string }

function parseTranslators($: ReturnType<typeof load>): Translator[] {
  const out: Translator[] = [];
  $('.b-translator__item').each((_, el) => {
    const $el = $(el);
    const id = $el.attr('data-translator_id');
    if (!id || out.some((t) => t.id === id)) return;
    out.push({
      id,
      name: ($el.attr('title') ?? $el.text()).trim(),
      premium: /b-prem_translator/.test($el.attr('class') ?? ''),
      camrip: $el.attr('data-camrip') ?? '0',
      ads: $el.attr('data-ads') ?? '0',
      director: $el.attr('data-director') ?? '0',
    });
  });
  return out;
}

/** The "go Premium" clip: about a minute, every segment cut from one file, zrkms.mp4. */
async function isPremiumStub(streams: Stream[]): Promise<boolean> {
  const raw = (streams[0] as Stream & { raw?: string }).raw;
  if (!raw) return false;
  try {
    const res = await fetchWithProxy(raw, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5000) }, fastify.log);
    if (!res.ok) return false;
    const text = await res.text();
    if (/\/zrkms\.mp4/.test(text)) return true;
    const total = [...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
    return total > 0 && total < 180;
  } catch {
    return false;
  }
}

async function fetchMovie(pageUrl: string, id: string, t: Translator): Promise<Stream[] | null> {
  const origin = new URL(pageUrl).origin;
  const body = new URLSearchParams({ id, translator_id: t.id, is_camrip: t.camrip, is_ads: t.ads, is_director: t.director, action: 'get_movie' });
  try {
    const res = await fetchWithProxy(
      `${origin}/ajax/get_cdn_series/?t=${Date.now()}`,
      {
        method: 'POST',
        body: body.toString(),
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: pageUrl,
          Origin: origin,
          ...(COOKIE ? { Cookie: COOKIE } : {}),
        },
      },
      fastify.log,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { success?: boolean; url?: string | false; subtitle?: string | false };
    if (!data.success || !data.url) return null;
    return parseStreamList(String(data.url), typeof data.subtitle === 'string' ? data.subtitle : undefined);
  } catch (err) {
    fastify.log.warn({ err, pageUrl, translator: t.id }, 'rezka movie fetch failed');
    return null;
  }
}

async function fetchEpisode(pageUrl: string, id: string, translator: string, season: number, episode: number): Promise<Stream[] | null> {
  const origin = new URL(pageUrl).origin;
  const body = new URLSearchParams({ id, translator_id: translator, season: String(season), episode: String(episode), action: 'get_stream' });
  try {
    const res = await fetchWithProxy(
      `${origin}/ajax/get_cdn_series/?t=${Date.now()}`,
      {
        method: 'POST',
        body: body.toString(),
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: pageUrl,
          Origin: origin,
          ...(COOKIE ? { Cookie: COOKIE } : {}),
        },
      },
      fastify.log,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { success?: boolean; url?: string | false; subtitle?: string | false };
    if (!data.success || !data.url) return null;
    return parseStreamList(String(data.url), typeof data.subtitle === 'string' ? data.subtitle : undefined);
  } catch (err) {
    fastify.log.warn({ err, pageUrl, season, episode }, 'rezka episode fetch failed');
    return null;
  }
}

/**
 * The player's stream list is either plain ("[720p]https://… or https://…, [1080p]…") or
 * obfuscated: "#h" + base64 with "//_//" + base64 of junk ("@@", "$$!", …) spliced in.
 */
function decodeStreamList(raw: string): string {
  if (!raw.startsWith('#h')) return raw;
  const junk = ['@', '#', '!', '^', '$'];
  const combos: string[] = [];
  for (const a of junk) for (const b of junk) combos.push(a + b);
  for (const a of junk) for (const b of junk) for (const c of junk) combos.push(a + b + c);
  let text = raw.slice(2).replace(/\/\/_\/\//g, '');
  for (const combo of combos) text = text.split(Buffer.from(combo).toString('base64')).join('');
  try {
    return Buffer.from(text, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function parseStreamList(rawList: string, subsRaw?: string): Stream[] {
  const list = decodeStreamList(rawList.replace(/\\\//g, '/'));
  const streams: Stream[] = [];
  for (const m of list.matchAll(/\[([^\]]+)\]([^,\[]+)/g)) {
    // Premium qualities ("1080p Ultra" with a Premium icon) play the "go Premium" clip.
    if (/pjs-prem-quality|prem-icon/.test(m[1])) continue;
    const label = m[1].replace(/<[^>]*>/g, '').trim();
    // "url or url": the first is HLS, the second MP4 of the same quality.
    const urls = m[2].split(/\s+or\s+/).map((u) => u.trim()).filter((u) => /^https?:\/\//.test(u));
    if (!urls.length) continue;
    const quality = /\d{3,4}p/i.exec(label)?.[0] ?? label;
    streams.push({ id: `rezka-${quality}`, title: label, url: viaProxy(urls[0]), quality, source: 'HDRezka', raw: urls[0] } as Stream);
  }
  streams.reverse(); // best quality first
  if (subsRaw && streams.length) {
    const subtitles = subsRaw.replace(/\\\//g, '/').split(',').map((sub) => {
      const sm = sub.trim().match(/\[(.*?)\](.+)/);
      return sm ? { url: sm[2].trim(), lang: sm[1], label: sm[1] } : null;
    }).filter(Boolean) as { url: string; lang?: string; label?: string }[];
    if (subtitles.length) streams[0].subtitles = subtitles;
  }
  return streams;
}

function extractStreamsFromHtml(html: string): Stream[] {
  const streamsMatch = html.match(/["']streams["']\s*:\s*"([^"]+)"/);
  const subsMatch = html.match(/["']subtitle["']\s*:\s*"([^"]*)"/);
  if (streamsMatch) return parseStreamList(streamsMatch[1], subsMatch?.[1]);

  const fileMatch = html.match(/["']file["']\s*:\s*"([^"]+)"/);
  if (!fileMatch) return [];
  const fileRaw = fileMatch[1].replace(/\\\//g, '/');
  const parts = fileRaw.split(',').map((p) => p.trim()).filter(Boolean);
  const streams: Stream[] = [];

  for (const part of parts) {
    const m = part.match(/\[(\d{3,4}p?)\](.+)/i);
    if (m) {
      const quality = m[1].toLowerCase().includes('p') ? m[1] : `${m[1]}p`;
      let url = m[2].trim();
      if (url.startsWith('//')) url = 'https:' + url;
      streams.push({
        id: `rezka-${quality}`,
        title: quality.toUpperCase(),
        url,
        quality,
        source: 'HDRezka',
      });
    } else if (part.startsWith('http')) {
      streams.push({
        id: `rezka-${streams.length}`,
        url: part,
        source: 'HDRezka',
      });
    }
  }

  if (streams.length === 0 && fileRaw.startsWith('http')) {
    streams.push({ id: 'rezka-0', url: fileRaw, source: 'HDRezka' });
  }

  if (subsMatch) {
    const subsRaw = subsMatch[1].replace(/\\\//g, '/');
    const subsParts = subsRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const subtitles = subsParts
      .map((s) => {
        const sm = s.match(/\[(.*?)\](.+)/);
        if (!sm) return null;
        let url = sm[2].trim();
        if (url.startsWith('//')) url = 'https:' + url;
        return { url, lang: sm[1], label: sm[1] };
      })
      .filter(Boolean) as { url: string; lang?: string; label?: string }[];
    if (subtitles.length && streams.length) {
      streams[0].subtitles = subtitles;
    }
  }

  return streams;
}

fastify.listen({ port: PORT, host: '0.0.0.0' })
  .catch((err) => {
    fastify.log.error(err, 'Failed to start rezka provider');
    process.exit(1);
  });
