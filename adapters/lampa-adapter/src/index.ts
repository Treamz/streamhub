import Fastify from 'fastify';
import cors from '@fastify/cors';
import fs from 'fs';
import path from 'path';

const PORT = Number(process.env.PORT ?? 7011);
const CORE_URL = process.env.CORE_URL ?? 'http://core:8080';

interface Stream {
  id: string;
  title?: string;
  url: string;
  quality?: string;
  source?: string;
  subtitles?: { url: string; lang?: string; label?: string }[];
  behaviorHints?: { proxyHeaders?: { request?: Record<string, string> } };
}

/**
 * What the plugin shows on a stream: the site (UAKino, HDRezka, SweetFox…), the voice or server
 * (lampa-ua packs "site · voice · player" into `source`; the others put the server and the
 * voice into `title`), the quality. Resolutions and audio notes are cut from the voice.
 */
function describe(s: Stream) {
  const parts = (s.source ?? '').split(' · ').map((x) => x.trim()).filter(Boolean);
  const site = parts[0] || 'StreamHub';
  // lampa-ua: "site · voice · player"; the player (Ashdi, Moon, HDVB…) is kept apart so a
  // remembered voice still matches when another player carries it.
  const player = parts.length > 2 ? parts[parts.length - 1] : undefined;
  const raw = parts.length > 1 ? parts.slice(1, player ? -1 : undefined) : (s.title ?? '').split(' · ');
  const voice = raw
    .map((x) => x.replace(/🔊/g, '').trim())
    .filter((x) => x && !/^\d{3,4}p$/i.test(x) && !/^\d{3,4}x\d{3,4}$/i.test(x) && !/^(серія|серия|episode)\s*\d+$/i.test(x))
    .join(' · ');
  const quality = s.quality ?? (s.title ?? '').match(/\b(2160|1080|720|480|360)p\b/i)?.[0] ?? (/(\d{3,4})x(\d{3,4})/.exec(s.title ?? '') ? `${/x(\d{3,4})/.exec(s.title ?? '')![1]}p` : undefined);
  return { site, voice: voice || site, player, quality, headers: s.behaviorHints?.proxyHeaders?.request };
}

interface CoreResponse {
  items?: any[];
  streams?: Stream[];
}

const fastify = Fastify({ logger: true });

await fastify.register(cors, {
  origin: '*',
});

fastify.get('/health', async () => ({ status: 'ok' }));

// One plugin under both names (older installs point at /plugin.js).
fastify.get('/plugin.js', async (_req, reply) => {
  const file = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'static', 'online_mod.js');
  const js = fs.readFileSync(file, 'utf-8');
  reply.type('application/javascript').send(js);
});

fastify.get('/online_mod.js', async (_req, reply) => {
  const file = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'static', 'online_mod.js');
  const js = fs.readFileSync(file, 'utf-8');
  reply.type('application/javascript').send(js);
});

fastify.get('/streams', async (request, reply) => {
  const { imdb, query, season, episode, year, type } = request.query as Record<string, string | undefined>;
  if (!imdb && !query) {
    // Gracefully return empty to avoid client errors when plugin lacks context
    return { streams: [] };
  }
  try {
    const payload = {
      imdb,
      query,
      season: season ? Number(season) : undefined,
      episode: episode ? Number(episode) : undefined,
      year: year ? Number(year) : undefined,
      type: type === 'movie' || type === 'series' ? type : undefined,
    };
    const res = await fetch(`${CORE_URL}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`Core responded with ${res.status}`);
    }
    const data = (await res.json()) as CoreResponse;
    return { streams: (data.streams ?? []).map((s) => ({ ...s, ...describe(s) })) };
  } catch (err) {
    request.log.error({ err }, 'streams failed');
    reply.code(502);
    return { error: (err as Error).message };
  }
});

fastify.listen({ port: PORT, host: '0.0.0.0' })
  .catch((err) => {
    fastify.log.error(err, 'Failed to start lampa adapter');
    process.exit(1);
  });
