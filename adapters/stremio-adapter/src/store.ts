/**
 * Saved configurations: the short `c=<id>` links. A configuration with the user's own modules
 * (addresses and keys) is too long and too private for the URL itself, so the settings page
 * saves it here and the manifest link carries only its id.
 *
 * One JSON file per configuration in CONFIG_DIR (a Docker volume on the VPS). The id is a hash
 * of the content, so saving the same settings twice gives the same link and nothing is ever
 * overwritten: a changed configuration is a new link.
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface ModuleRef {
  url: string;
  key?: string;
}

export interface StoredConfig {
  /** The `key=value|…` text of the other settings (sources, catalogs, quality, sort). */
  config: string;
  modules: ModuleRef[];
}

const DIR = process.env.CONFIG_DIR ?? '/data/configs';
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const STORE_ID = /^[0-9A-Za-z]{12}$/;
const cache = new Map<string, StoredConfig>();

function idOf(text: string): string {
  let n = BigInt('0x' + createHash('sha256').update(text).digest('hex').slice(0, 24));
  let id = '';
  for (let i = 0; i < 12; i++) {
    id = ALPHABET[Number(n % 62n)] + id;
    n /= 62n;
  }
  return id;
}

export async function saveConfig(value: StoredConfig): Promise<string> {
  const record: StoredConfig = {
    config: value.config,
    modules: value.modules.map((m) => ({ url: m.url, ...(m.key ? { key: m.key } : {}) })),
  };
  const text = JSON.stringify(record);
  const id = idOf(text);
  if (!cache.has(id)) {
    await mkdir(DIR, { recursive: true });
    await writeFile(join(DIR, `${id}.json`), text, { flag: 'w' });
    cache.set(id, record);
  }
  return id;
}

export async function loadConfig(id: string): Promise<StoredConfig | null> {
  if (!STORE_ID.test(id)) return null;
  const hit = cache.get(id);
  if (hit) return hit;
  try {
    const record = JSON.parse(await readFile(join(DIR, `${id}.json`), 'utf8')) as StoredConfig;
    cache.set(id, record);
    if (cache.size > 5000) cache.delete(cache.keys().next().value!);
    return record;
  } catch {
    return null;
  }
}
