/**
 * Per-user addon configuration, carried in the first path segment as Torrentio does:
 *   /{config}/manifest.json   with config = "key=value|key=value", lists comma-separated.
 *
 *   sources=animeon,uakino,rezka   source ids to ask Core for (default: every source not marked
 *                                  defaultOff; the page leaves it out when that is the choice)
 *   order=rezka,animeon,...        source priority for sort=source: streams of the listed sources
 *                                  first, in this order (by the stream's sourceId); the rest after
 *   catalogs=animeon-new,...       catalogs to show (default: all; "none" = no catalogs)
 *   qualityfilter=480p,unknown     quality groups to hide
 *   sort=quality                   "source" (by order=, then provider order; default) or "quality"
 *   realdebrid=KEY                 Real-Debrid key for magnet links
 *   c=Ab12Cd34Ef56                 a saved configuration (store.ts): its settings and the user's
 *                                  own modules; keys given next to it override its settings
 *
 * Defaults are left out when serialising, so the plain URL is the default configuration.
 */

import { loadConfig, type ModuleRef } from './store.js';

export const QUALITY_GROUPS = ['2160p', '1080p', '720p', '480p', 'unknown'] as const;
export type QualityGroup = (typeof QUALITY_GROUPS)[number];
export const SORTS = ['source', 'quality'] as const;
export type SortMode = (typeof SORTS)[number];

export interface AddonConfig {
  sources?: string[];
  /** Source ids in priority order (sort=source); unlisted sources follow in the default order. */
  order?: string[];
  catalogs?: string[];
  qualityFilter: QualityGroup[];
  sort: SortMode;
  realdebrid?: string;
  /** The user's own modules (only from a saved configuration). */
  modules?: ModuleRef[];
  /** The saved configuration this came from. */
  stored?: string;
}

export const DEFAULT_CONFIG: AddonConfig = { qualityFilter: [], sort: 'source' };

const LIST_KEYS = new Set(['sources', 'order', 'catalogs', 'qualityfilter']);

export function parseConfig(segment?: string): AddonConfig {
  const config: AddonConfig = { ...DEFAULT_CONFIG, qualityFilter: [] };
  if (!segment) return config;
  let raw = segment;
  try {
    raw = decodeURIComponent(segment);
  } catch {
    /* keep it as is */
  }
  for (const pair of raw.split('|')) {
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const key = pair.slice(0, i).trim().toLowerCase();
    const value = pair.slice(i + 1).trim();
    const list = LIST_KEYS.has(key) ? value.split(',').map((x) => x.trim()).filter(Boolean) : [];
    if (key === 'sources' && list.length) config.sources = list.map((x) => x.toLowerCase());
    else if (key === 'order' && list.length) config.order = [...new Set(list.map((x) => x.toLowerCase()))];
    else if (key === 'catalogs' && list.length) config.catalogs = list;
    else if (key === 'qualityfilter') config.qualityFilter = list.filter((x): x is QualityGroup => (QUALITY_GROUPS as readonly string[]).includes(x));
    else if (key === 'sort' && (SORTS as readonly string[]).includes(value)) config.sort = value as SortMode;
    else if (key === 'realdebrid' && value) config.realdebrid = value;
    else if (key === 'c' && value) config.stored = value;
  }
  return config;
}

/** parseConfig, with a saved configuration (`c=<id>`) loaded under the keys given beside it. */
export async function resolveConfig(segment?: string): Promise<AddonConfig | null> {
  const config = parseConfig(segment);
  if (!config.stored) return config;
  const saved = await loadConfig(config.stored);
  if (!saved) return null;
  const base = parseConfig(saved.config);
  let raw = segment ?? '';
  try {
    raw = decodeURIComponent(raw);
  } catch {
    /* keep it as is */
  }
  const own = parseConfig(raw);
  const has = (k: string) => raw.split('|').some((pair) => pair.trim().toLowerCase().startsWith(`${k}=`));
  return {
    sources: has('sources') ? own.sources : base.sources,
    order: has('order') ? own.order : base.order,
    catalogs: has('catalogs') ? own.catalogs : base.catalogs,
    qualityFilter: has('qualityfilter') ? own.qualityFilter : base.qualityFilter,
    sort: has('sort') ? own.sort : base.sort,
    realdebrid: own.realdebrid ?? base.realdebrid,
    modules: saved.modules,
    stored: config.stored,
  };
}

/** Looks like a config segment rather than a route name ("manifest.json", "catalog", …). */
export function isConfigSegment(segment: string): boolean {
  return segment.includes('=');
}

/** `all.sources` is the default set (the sources not marked defaultOff). */
export function serializeConfig(config: AddonConfig, all: { sources: string[]; catalogs: string[] }): string {
  const parts: string[] = [];
  if (config.sources && !sameSet(config.sources, all.sources)) parts.push(`sources=${config.sources.join(',')}`);
  if (config.order?.length) parts.push(`order=${config.order.join(',')}`);
  if (config.catalogs && !sameSet(config.catalogs, all.catalogs)) parts.push(`catalogs=${config.catalogs.length ? config.catalogs.join(',') : 'none'}`);
  if (config.qualityFilter.length) parts.push(`qualityfilter=${config.qualityFilter.join(',')}`);
  if (config.sort !== 'source') parts.push(`sort=${config.sort}`);
  if (config.realdebrid) parts.push(`realdebrid=${config.realdebrid}`);
  if (config.stored) parts.unshift(`c=${config.stored}`);
  return parts.join('|');
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/**
 * Rank of a stream's source under `order=`: its place in the list, or after every listed one
 * (unlisted and untagged streams keep their order among themselves).
 */
export function sourceRank(order: string[] | undefined, sourceId?: string): number {
  if (!order?.length) return 0;
  const i = sourceId ? order.indexOf(sourceId.toLowerCase()) : -1;
  return i < 0 ? order.length : i;
}

export function qualityGroup(quality?: string, title?: string): QualityGroup {
  const text = `${quality ?? ''} ${title ?? ''}`.toLowerCase();
  if (/2160p|\b4k\b|uhd/.test(text)) return '2160p';
  if (/1080p|1440p|full\s*hd|fhd/.test(text)) return '1080p';
  if (/720p|\bhd\b/.test(text)) return '720p';
  if (/(480|360|240)p|\bsd\b/.test(text)) return '480p';
  return 'unknown';
}

export function qualityRank(group: QualityGroup): number {
  return group === 'unknown' ? QUALITY_GROUPS.length : QUALITY_GROUPS.indexOf(group);
}
