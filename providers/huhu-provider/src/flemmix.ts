import vm from 'node:vm';

/**
 * Flemmix (flemmix.mobi): French DLE site, films and series in VF (French dub) and VOSTFR
 * (French subtitles). Found by title, checked against the year (films) or season (series).
 *
 * - Search: POST /index.php?controller=ajax&mod=search (query) answers only with the cookie
 *   h_check the home page sets from JS and with browser headers (Accept-Language and
 *   Sec-Fetch-Site at least); without them LiteSpeed says 403.
 * - Films: every player is <a data-v="fx1_…"> (the main block VF, `.vostfr-links` VOSTFR),
 *   its host name base64 in <span data-n>. Series: one page per season, episode N's players in
 *   `.epNvf` (VF) and `.epNvs` (VOSTFR).
 * - POST /ajax_player.php turns a token into the embed URL, but answers dead decoys unless the
 *   body carries the page's key and signature (k, s, t), added by an obfuscated script in the
 *   page's head that wraps XMLHttpRequest. That script is run in an empty vm context whose
 *   stubs are defined inside it, so only a string comes out.
 */

export const FLEMMIX_URL = (process.env.FLEMMIX_URL ?? 'https://flemmix.mobi').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const TMDB_KEY = (process.env.TMDB_API_KEY ?? '').trim();

const HEADERS: Record<string, string> = {
  'User-Agent': UA,
  Cookie: 'h_check=25',
  Referer: `${FLEMMIX_URL}/`,
  Origin: FLEMMIX_URL,
  'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
  'Sec-Fetch-Site': 'same-origin',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Dest': 'empty',
  'sec-ch-ua': '"Google Chrome";v="159", "Not/A)Brand";v="8", "Chromium";v="159"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"macOS"',
};

export interface FlemmixLink {
  embed: string;
  lang: 'VF' | 'VOSTFR';
  host: string;
}

/* ---------- titles ---------- */

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&[a-z]+;|&#\d+;/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

interface Titles {
  names: string[];
  year?: number;
}

const titleCache = new Map<string, { at: number; value: Titles | null }>();

async function titles(imdb: string, series: boolean): Promise<Titles | null> {
  const key = (series ? 's:' : 'm:') + imdb;
  const hit = titleCache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.value;
  const names = new Set<string>();
  let year: number | undefined;
  if (TMDB_KEY) {
    const v4 = TMDB_KEY.length > 40;
    const url = `https://api.themoviedb.org/3/find/${imdb}?external_source=imdb_id&language=fr-FR${v4 ? '' : '&api_key=' + encodeURIComponent(TMDB_KEY)}`;
    const res = await fetch(url, { headers: v4 ? { Authorization: `Bearer ${TMDB_KEY}` } : {}, signal: AbortSignal.timeout(4000) }).catch(() => null);
    const data = res?.ok ? ((await res.json()) as any) : null;
    const r = (series ? data?.tv_results : data?.movie_results)?.[0];
    if (r) {
      for (const n of [r.title, r.name, r.original_title, r.original_name]) if (n) names.add(n);
      year = Number(String(r.release_date ?? r.first_air_date ?? '').slice(0, 4)) || undefined;
    }
  }
  if (!names.size) {
    const res = await fetch(`https://v3-cinemeta.strem.io/meta/${series ? 'series' : 'movie'}/${imdb}.json`, { signal: AbortSignal.timeout(4000) }).catch(() => null);
    const meta = res?.ok ? ((await res.json()) as any)?.meta : null;
    if (meta?.name) names.add(meta.name);
    year = year ?? (Number(String(meta?.releaseInfo ?? meta?.year ?? '').slice(0, 4)) || undefined);
  }
  const value = names.size ? { names: [...names], year } : null;
  titleCache.set(key, { at: Date.now(), value });
  if (titleCache.size > 3000) titleCache.delete(titleCache.keys().next().value!);
  return value;
}

/* ---------- search ---------- */

interface Hit {
  url: string;
  title: string;
  year?: number;
}

async function search(query: string): Promise<Hit[]> {
  const res = await fetch(`${FLEMMIX_URL}/index.php?controller=ajax&mod=search`, {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    body: new URLSearchParams({ query, skin: 'flemmixnew' }).toString(),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`flemmix search ${res.status}`);
  const html = await res.text();
  const hits: Hit[] = [];
  for (const m of html.matchAll(/<a href="([^"]+)" class="fsr-wrap">([\s\S]*?)<\/a>/g)) {
    const title = /<span class="fsr-title">([^<]*)<\/span>/.exec(m[2])?.[1] ?? '';
    const year = Number(/<span class="fsr-year">(\d{4})<\/span>/.exec(m[2])?.[1]) || undefined;
    hits.push({ url: m[1], title, year });
  }
  return hits;
}

/** The page of this film, or of this season of the series. */
async function findPage(imdb: string, season?: number): Promise<string | null> {
  const series = season != null;
  const t = await titles(imdb, series);
  if (!t) return null;
  const wanted = new Set(t.names.map(norm));
  const seen = new Set<string>();
  for (const name of t.names) {
    if (seen.has(norm(name))) continue;
    seen.add(norm(name));
    const hits = await search(name).catch(() => [] as Hit[]);
    for (const h of hits) {
      const s = /-saison-(\d+)(?:-[a-z0-9-]*)?\.html$/i.exec(h.url);
      if (series) {
        if (!s || Number(s[1]) !== season) continue;
        const base = norm(h.title.replace(/\s*-\s*saison\s*\d+.*$/i, ''));
        if (wanted.has(base)) return h.url;
      } else {
        if (s) continue;
        // "Matrix (1999)": the year in the title is the site's, not the film's name.
        if (!wanted.has(norm(h.title.replace(/\s*\(\d{4}\)\s*$/, '')))) continue;
        if (t.year && h.year && Math.abs(h.year - t.year) > 1) continue;
        return h.url;
      }
    }
  }
  return null;
}

/* ---------- players ---------- */

/** The page's anti-bot script as a function token -> signed ajax_player body. */
function signer(html: string): ((token: string) => string) | null {
  const m = /<script data-cfasync="false">(\(function\(\)\{var _[A-Za-z]+\d+=\[[\s\S]*?ajax_player\.php[\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  const code = m[1];
  const prelude = `
    var __out = '';
    var window = { addEventListener: function () {} };
    var document = { documentElement: {} };
    var navigator = { webdriver: false, userAgent: ${JSON.stringify(UA)} };
    function XMLHttpRequest() {}
    XMLHttpRequest.prototype.open = function () {};
    XMLHttpRequest.prototype.send = function (b) { __out = String(b); };`;
  return (token: string) => {
    const ctx = vm.createContext({});
    vm.runInContext(prelude, ctx, { timeout: 100 });
    vm.runInContext(code, ctx, { timeout: 200 });
    const body = 'v=' + encodeURIComponent(token) + '&k=&b=1';
    const out = vm.runInContext(`(function(){var x=new XMLHttpRequest();x.open('POST','/ajax_player.php',true);x.send(${JSON.stringify(body)});return __out;})()`, ctx, { timeout: 100 });
    return typeof out === 'string' && out ? out : body;
  };
}

const HOST_NAMES: Array<[RegExp, string]> = [
  [/voe|brittanytotalunder/i, 'VOE'],
  [/vidmoly/i, 'Vidmoly'],
  [/lumacdn|streamc/i, 'Streamc'],
  [/uqload/i, 'Uqload'],
  [/morencius|filelions|vidhide/i, 'Filelions'],
  [/hanerix|streamwish|swish/i, 'StreamWish'],
  [/vidara/i, 'Vidara'],
  [/playmogo|dood/i, 'Doodstream'],
  [/mixdrop|miixdrop/i, 'Mixdrop'],
];

function hostOf(embed: string, label?: string): string {
  const s = `${label ?? ''} ${new URL(embed).hostname}`;
  for (const [re, name] of HOST_NAMES) if (re.test(s)) return name;
  return new URL(embed).hostname.replace(/^www\./, '').split('.')[0];
}

// Doodstream's playmogo refuses datacenter addresses, Vidara's page isn't read yet.
const SKIP = /^(Doodstream|Vidara)$/;

export async function links(imdb: string, season?: number, episode?: number): Promise<FlemmixLink[]> {
  const page = await findPage(imdb, season);
  if (!page) return [];
  const res = await fetch(page, { headers: HEADERS, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`flemmix page ${res.status}`);
  const html = await res.text();
  const sign = signer(html);

  const tokens: Array<{ token: string; lang: 'VF' | 'VOSTFR'; label?: string }> = [];
  if (season != null) {
    for (const [suffix, lang] of [['vf', 'VF'], ['vs', 'VOSTFR']] as const) {
      const block = new RegExp(`class="ep${episode ?? 1}${suffix}"[^>]*>([\\s\\S]*?)</div>`).exec(html)?.[1] ?? '';
      for (const t of block.matchAll(/data-v="([^"]+)"/g)) tokens.push({ token: t[1], lang });
    }
  } else {
    const vostfrAt = html.indexOf('class="vostfr-links"');
    for (const t of html.matchAll(/<a data-v="([^"]+)"[^>]*>\s*<span(?: data-n="([^"]*)")?[^>]*>([^<]*)/g)) {
      const label = t[2] ? Buffer.from(t[2], 'base64').toString('utf8') : t[3];
      tokens.push({ token: t[1], lang: vostfrAt > 0 && t.index! > vostfrAt ? 'VOSTFR' : 'VF', label });
    }
  }

  const out = await Promise.all(
    tokens.slice(0, 16).map(async (t) => {
      try {
        const r = await fetch(`${FLEMMIX_URL}/ajax_player.php`, {
          method: 'POST',
          headers: { ...HEADERS, Referer: page, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: sign ? sign(t.token) : `v=${encodeURIComponent(t.token)}&k=&b=1`,
          signal: AbortSignal.timeout(4000),
        });
        const u = ((await r.json()) as { u?: string })?.u;
        if (!u || !/^https?:\/\//.test(u)) return null;
        const host = hostOf(u, t.label);
        if (SKIP.test(host)) return null;
        // VOE's mirrors change name; HUHU.TO's resolver knows voe.sx.
        const embed = host === 'VOE' ? `https://voe.sx/e/${new URL(u).pathname.split('/').filter(Boolean).pop()}` : u;
        return { embed, lang: t.lang, host } as FlemmixLink;
      } catch {
        return null;
      }
    }),
  );
  const seen = new Set<string>();
  return out.filter((x): x is FlemmixLink => !!x && !seen.has(x.embed) && !!seen.add(x.embed));
}
