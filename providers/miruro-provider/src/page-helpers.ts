export type Code = Record<string, unknown>;
export type ParsedObject = Record<string, any>;

export interface EpisodeInfo {
  id: string;
  number: number;
  title?: string;
}

export interface MediaMeta {
  id: string;
  title?: Record<string, string>;
  episodeCount?: number;
  format?: string;
  year?: number;
  cover?: string;
}

export interface ParsedWatch {
  meta: MediaMeta;
  episodes: EpisodeInfo[];
  ssub?: ParsedObject;
  sub?: ParsedObject;
  dub?: ParsedObject;
}

export interface MediaLink {
  id: string;
  slug: string;
  title: string;
  type: 'movie' | 'series';
  year?: number;
  poster?: string;
  imdb?: string;
  format?: string;
  episodeCount?: number;
}

export interface ServerData {
  server: Record<string, unknown>;
  media: Record<string, any> | null;
  episodes: EpisodeInfo[];
  links: MediaLink[];
  chunks: unknown[];
  watch: ParsedWatch | null;
}

const RESOLVE_TEST = /^\s*['"]?([A-Za-z_$][\w$]*)['"]?\s*:/;
const RESOLVE_TOKEN = /__sveltekit_[\w$]+\.resolve\(\s*\d+\s*,\s*\(\)\s*=>\s*/g;

export function evalCode(src: string, scope: Code): unknown {
  const names = Object.keys(scope).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
  const values = names.map((name) => scope[name]);
  const fn = new Function(...names, `"use strict"; return (${src});`);
  const result = fn(...values);
  if (result === undefined) return undefined;
  return JSON.parse(JSON.stringify(result));
}

export function scanObject(text: string, at: number): { source: string; end: number } | null {
  if (text[at] !== '{') return null;
  let depth = 0;
  let quote: string | null = null;
  let i = at;
  for (; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) break;
    }
  }
  if (i >= text.length) return null;
  return { source: text.slice(at, i + 1), end: i + 1 };
}

export function splitAssignments(src: string, scope: Code = {}): Code {
  const text = src.trim();
  const inner = text.startsWith('{') ? text.slice(1, -1) : text;
  let i = 0;
  while (i < inner.length) {
    while (i < inner.length && /[\s;,]/.test(inner[i])) i++;
    if (i >= inner.length) break;
    const m = RESOLVE_TEST.exec(inner.slice(i));
    if (!m) break;
    const key = m[1];
    const j = i + m[0].length;
    if (inner[j] === '{' || inner[j] === '[') {
      const open = inner[j];
      const close = open === '{' ? '}' : ']';
      let depth = 0;
      let quote: string | null = null;
      let stop = inner.length;
      for (let k = j; k < inner.length; k++) {
        const ch = inner[k];
        if (quote) {
          if (ch === '\\') k++;
          else if (ch === quote) quote = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
          quote = ch;
          continue;
        }
        if (ch === open) depth++;
        else if (ch === close) {
          depth--;
          if (depth === 0) {
            stop = k + 1;
            break;
          }
        }
      }
      scope[key] = inner.slice(j, stop).trim();
      i = skipSeparators(inner, stop);
      continue;
    }
    let depth = 0;
    let quote: string | null = null;
    let end = inner.length;
    for (let k = j; k < inner.length; k++) {
      const ch = inner[k];
      if (quote) {
        if (ch === '\\') k++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        continue;
      }
      if (ch === '{' || ch === '[' || ch === '(') depth++;
      else if (ch === '}' || ch === ']' || ch === ')') {
        if (depth === 0) {
          end = k;
          break;
        }
        depth--;
      } else if (depth === 0 && (ch === ';' || ch === ',')) {
        end = k;
        break;
      }
    }
    let value = inner.slice(j, end).trim();
    while (value.endsWith(',') || value.endsWith(';')) value = value.slice(0, -1).trim();
    if (value) scope[key] = value;
    i = skipSeparators(inner, end);
  }
  return scope;
}

function skipSeparators(text: string, from: number): number {
  let i = from;
  while (i < text.length && /[\s;,]/.test(text[i])) i++;
  return i;
}

export function applyScopedAssignments(scope: Code): Code {
  const out: Code = { ...scope };
  for (const key of Object.keys(scope)) {
    const dot = key.indexOf('.');
    if (dot < 0) continue;
    const base = key.slice(0, dot);
    const rest = key.slice(dot + 1);
    const current = out[base];
    const target: Record<string, unknown> =
      current && typeof current === 'object' && !Array.isArray(current) ? { ...(current as Record<string, unknown>) } : {};
    target[rest] = scope[key];
    out[base] = target;
  }
  return out;
}

export function normalizeResolved(value: unknown): unknown {
  let v = value;
  while (Array.isArray(v) && v.length === 1) v = v[0];
  return v;
}

export function readServerData(html: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const needle = 'type:"data",data:';
  let from = 0;
  for (;;) {
    const at = html.indexOf(needle, from);
    if (at < 0) break;
    from = at + needle.length;
    const scanned = scanObject(html, at + needle.length);
    if (!scanned) continue;
    Object.assign(out, splitAssignments(scanned.source));
  }
  const propsAt = html.indexOf('type:"props",props:');
  if (propsAt >= 0) {
    const scanned = scanObject(html, propsAt + 'type:"props",props:'.length);
    if (scanned) Object.assign(out, splitAssignments(scanned.source));
  }
  return out;
}

export function readPageCode(html: string): Record<string, unknown> {
  const codeAt = html.indexOf('code:{');
  if (codeAt >= 0) {
    const scanned = scanObject(html, codeAt + 'code:'.length);
    if (scanned) return splitAssignments(scanned.source);
  }
  return {};
}

function readExpression(text: string): string | null {
  const end = text.indexOf('</script>');
  let tail = end >= 0 ? text.slice(0, end) : text.slice(0, 6000);
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < tail.length; i++) {
    const ch = tail[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth--;
      if (depth === 0) return tail.slice(0, i + 1);
    }
  }
  return null;
}

function evaluateChunk(expression: string, scope: Code): unknown {
  try {
    return evalCode(expression, scope);
  } catch {
    const wrapper = expression.match(/\(function\s*\(([\w$\s,]+)\)\s*\{([\s\S]*)\}\s*\(/);
    if (!wrapper) return undefined;
    try {
      const inner = applyScopedAssignments({ ...scope, ...splitAssignments(wrapper[2]) });
      return evalCode(expression, inner);
    } catch {
      return undefined;
    }
  }
}

export function runResolveChunks(html: string, code: Record<string, unknown>): unknown[] {
  const out: unknown[] = [];
  RESOLVE_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = RESOLVE_TOKEN.exec(html))) {
    const rest = html.slice(match.index + match[0].length);
    const expression = readExpression(rest);
    if (!expression) continue;
    const value = evaluateChunk(expression, applyScopedAssignments({ ...code }));
    if (value !== undefined) out.push(normalizeResolved(value));
  }
  return out;
}

/** Turns a top-level code value (source string) into plain JSON data. */
function materialize(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return evalCode(value, {});
  } catch {
    return undefined;
  }
}

export function findMedia(server: Record<string, unknown>): Record<string, any> | null {
  for (const key of ['detail', 'media', 'anime']) {
    const value = materialize(server[key]);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, any>;
  }
  return null;
}

/** Flattens `[[a,b],[c]]` and `[a,b]` row containers into a flat row list. */
function rowsOf(value: unknown): ParsedObject[] {
  const out: ParsedObject[] = [];
  const walk = (v: unknown, depth = 0) => {
    if (!Array.isArray(v) || depth > 3) return;
    for (const item of v) {
      if (!item || typeof item !== 'object') continue;
      if (Array.isArray(item)) walk(item, depth + 1);
      else out.push(item as ParsedObject);
    }
  };
  walk(value);
  return out;
}

export function findEpisodes(server: Record<string, unknown>, chunks: unknown[]): EpisodeInfo[] {
  const out: EpisodeInfo[] = [];
  const push = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const ep of list) {
      if (!ep || typeof ep !== 'object') continue;
      const number = Number((ep as any).number);
      if (!Number.isFinite(number) || number <= 0) continue;
      out.push({ id: String((ep as any).id ?? number), number, title: (ep as any).title || undefined });
    }
  };

  push(materialize(server.episodes));
  for (const chunk of chunks) {
    if (chunk && typeof chunk === 'object' && !Array.isArray(chunk)) {
      push((chunk as ParsedObject).episodes);
      continue;
    }
    for (const row of rowsOf(chunk)) {
      const eps = row.episodes;
      if (Array.isArray(eps)) push(eps);
      else if (Number.isFinite(row.number)) push([row]);
    }
  }
  const byNumber = new Map<number, EpisodeInfo>();
  for (const ep of out) if (!byNumber.has(ep.number)) byNumber.set(ep.number, ep);
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

export function isStreamsList(value: unknown): value is ParsedObject[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((row) => Array.isArray((row as ParsedObject)?.tracks)) &&
    !Array.isArray((value[0] as ParsedObject)?.title)
  );
}

export function buildWatch(media: Record<string, any> | null, episodes: EpisodeInfo[], chunks: unknown[]): ParsedWatch {
  const meta: MediaMeta = {
    id: String(media?.id ?? ''),
    title: media?.title,
    episodeCount: media?.episode_count ?? media?.episodeCount,
    format: media?.format,
    year: media?.season_year ?? media?.seasonYear,
    cover: media?.cover_url ?? media?.coverImage,
  };

  // The streams chunk is either `[{episodeNumber, tracks}]` or a bare
  // `{episodeNumber, tracks}` row; other chunks are episode/media lists.
  const candidates = chunks.map((chunk) => {
    const list = Array.isArray(chunk) ? chunk : [chunk];
    const valid = list.filter((row) => Array.isArray(row?.['tracks']));
    return valid.length ? valid : null;
  });
  const streams = candidates.find((list): list is ParsedObject[] => Array.isArray(list) && list.length > 0);
  if (!streams?.length) return { meta, episodes };

  const row = streams.find((r) => Number(r.episodeNumber) === episodes[0]?.number) ?? streams[0];
  const tracks: ParsedObject[] = Array.isArray(row?.tracks) ? row.tracks : [];
  const pick = (name: string) => tracks.find((track) => track?.track === name) as ParsedObject | undefined;

  return { meta, episodes, ssub: pick('ssub'), sub: pick('sub'), dub: pick('dub') };
}

export function formatToType(format?: string): 'movie' | 'series' {
  return (format ?? '').toUpperCase() === 'MOVIE' ? 'movie' : 'series';
}

export function pickTitle(title: unknown): string | undefined {
  if (title && typeof title === 'object') {
    const t = title as Record<string, string>;
    return t.english || t.romaji || t.native;
  }
  return typeof title === 'string' ? title : undefined;
}

export function slugFor(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  return slug || 'anime';
}

export function humanize(slug: string): string {
  return slug
    .replace(/-+$/, '')
    .split('-')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ');
}

function toMediaLink(value: unknown): MediaLink | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const media = value as ParsedObject;
  const id = String(media.id ?? '');
  if (!/^[A-Za-z0-9_-]{32}$/.test(id)) return null;
  const title = pickTitle(media.title ?? media.titles);
  const imdbList = media.external_ids?.imdb ?? media.externalIds?.imdb;
  return {
    id,
    slug: slugFor(title ?? id),
    title: title ?? id,
    type: formatToType(media.format),
    year: media.season_year ?? media.seasonYear,
    poster: media.cover_url ?? media.coverImage?.extraLarge ?? media.coverImage?.large ?? media.coverImage,
    imdb: Array.isArray(imdbList) ? imdbList[0] : undefined,
    format: media.format,
    episodeCount: media.episode_count ?? media.episodeCount,
  };
}

export function collectLinks(server: Record<string, unknown>, html: string): MediaLink[] {
  const known = new Map<string, MediaLink>();

  // Ordered lists first: search / trending rows carry titles, years and imdb ids.
  const lists: unknown[] = [];
  for (const key of ['items', 'results', 'hero']) {
    const value = materialize(server[key]);
    if (Array.isArray(value)) lists.push(...value);
  }
  for (const key of ['seasons', 'related']) {
    const value = materialize(server[key]);
    if (Array.isArray(value)) lists.push(...value);
  }
  addToList(known, lists);

  const detail = materialize(server.detail) ?? materialize(server.media);
  if (detail) addToList(known, [detail]);

  const out: MediaLink[] = [...known.values()];
  const seen = new Set(out.map((link) => link.id));
  const re = /\/info\/([A-Za-z0-9_-]{32})\/([A-Za-z0-9_-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const [, id, slug] = m;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, slug, title: humanize(slug), type: 'series' });
  }
  return out;
}

function addToList(known: Map<string, MediaLink>, list: unknown[]) {
  for (const value of list) {
    const link = toMediaLink(value);
    if (link && !known.has(link.id)) known.set(link.id, link);
  }
}

/** Reads the search page's `hasMore` / `nextCursor` so callers can page. */
export function readPaging(server: Record<string, unknown>): { hasMore: boolean; cursor?: string } {
  const hasMore = server.hasMore === 'true' || server.has_more === 'true';
  const cursorRaw = materialize(server.nextCursor ?? server.next_cursor);
  const cursor = typeof cursorRaw === 'string' && cursorRaw ? cursorRaw : undefined;
  return { hasMore, cursor };
}

/** Rebuilds the search `filters` object, which the server parses from source. */
export function searchFilters(server: Record<string, unknown>): ParsedObject | null {
  const filters = materialize(server.filters);
  return filters && typeof filters === 'object' && !Array.isArray(filters) ? (filters as ParsedObject) : null;
}

export function parsePage(html: string): ServerData {
  const server = readServerData(html);
  const code = readPageCode(html);
  const chunks = runResolveChunks(html, code);
  const media = findMedia(server);
  const episodes = findEpisodes(server, chunks);
  const watch = episodes.length || media ? buildWatch(media, episodes, chunks) : null;
  return { server, media, episodes, links: collectLinks(server, html), chunks, watch };
}
