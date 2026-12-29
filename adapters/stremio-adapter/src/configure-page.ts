import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUALITY_GROUPS, type AddonConfig } from './config.js';

/**
 * The settings page is a React app in web/ (Liquid Glass components, Vite + Tailwind), built
 * into dist/web. The server inlines the page state into its index.html and serves the built
 * files under /ui/. Texts and their translations (EN/UK/RU) live in web/src/i18n.ts.
 */

export interface PageProvider {
  id: string;
  name: string;
  /** One of the user's own modules (its id is its namespace, `u1a2b3c`). */
  module?: boolean;
  sources: Array<{ id: string; name: string; description?: string; anime?: boolean; languages?: string[]; kinds?: string[]; defaultOff?: boolean }>;
}

export interface PageCatalog {
  id: string;
  type: string;
  name: string;
  /** Only answers a search (Stremio shows it in search results, not on the board). */
  search?: boolean;
}

export interface PageState {
  name: string;
  version: string;
  logo?: string;
  providers: PageProvider[];
  catalogs: PageCatalog[];
  config: AddonConfig;
  /** The user's own modules with their namespace and, when one is not working, why. */
  modules?: Array<{ url: string; key?: string; ns?: string; error?: string }>;
}

// dist/web next to the compiled server; WEB_DIR overrides it (the dev stack runs src/ with ts-node).
export const WEB_DIR = normalize((process.env.WEB_DIR ?? fileURLToPath(new URL('./web/', import.meta.url))) + sep);

export function pageData(state: PageState) {
  return { ...state, qualityGroups: [...QUALITY_GROUPS] };
}

let template: string | null = null;

export async function renderConfigurePage(state: PageState): Promise<string> {
  template ??= await readFile(join(WEB_DIR, 'index.html'), 'utf8');
  const json = JSON.stringify(pageData(state)).replace(/</g, '\\u003c');
  return template
    .replace('<!--streamhub-state-->', `<script id="streamhub-state" type="application/json">${json}</script>`)
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(state.name)} — settings</title>`);
}

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
};

/** A built file under /ui/ (hashed names, cached for a year), or null. */
export async function readWebAsset(path: string): Promise<{ body: Buffer; type: string } | null> {
  const file = normalize(join(WEB_DIR, path));
  if (!file.startsWith(WEB_DIR) || file.endsWith(sep) || file.endsWith('index.html')) return null;
  try {
    return { body: await readFile(file), type: TYPES[extname(file)] ?? 'application/octet-stream' };
  } catch {
    return null;
  }
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
