import type { FastifyInstance, FastifyRequest } from 'fastify';
import fetch from 'node-fetch';
import {
  contentTypeFor,
  manifestFor,
  originOf,
  proxyFetch,
  upstreamHeaders,
} from './edge-helpers.js';

export function registerStreamProxy(app: FastifyInstance) {
  app.get('/proxy', async (request: FastifyRequest, reply) => {
    const target = (request.query as Record<string, string | undefined>).u;
    if (!target || !/^https?:\/\//i.test(target)) {
      reply.code(400).send({ error: 'u is required' });
      return;
    }

    const origin = originOf(request.headers as Record<string, unknown>, request.protocol);
    try {
      const manifest = await manifestFor(target, origin);
      if (manifest) {
        reply
          .header('Access-Control-Allow-Origin', '*')
          .header('Cache-Control', 'no-cache')
          .type('application/vnd.apple.mpegurl')
          .send(manifest);
        return;
      }

      const res = await fetch(target, { headers: upstreamHeaders(target), redirect: 'follow' });
      if (!res.ok) {
        request.log.warn({ status: res.status, target: target.slice(0, 100) }, 'miruro proxy upstream refused');
        reply.code(res.status).send({ error: 'upstream ' + res.status });
        return;
      }

      const buffer = Buffer.from(await res.arrayBuffer());
      reply
        .header('Access-Control-Allow-Origin', '*')
        .header('Cache-Control', 'public, max-age=3600')
        .type(contentTypeFor(target, res.headers.get('content-type')))
        .send(buffer);
    } catch (error) {
      request.log.warn({ err: error }, 'miruro proxy failed');
      reply.code(502).send({ error: (error as Error).message });
    }
  });

  app.get('/subtitles', async (request: FastifyRequest, reply) => {
    const target = (request.query as Record<string, string | undefined>).u;
    if (!target || !/^https?:\/\//i.test(target)) {
      reply.code(400).send({ error: 'u is required' });
      return;
    }
    try {
      const res = await fetch(target, { headers: upstreamHeaders(target), redirect: 'follow' });
      if (!res.ok) {
        reply.code(res.status).send({ error: 'upstream ' + res.status });
        return;
      }
      reply.header('Access-Control-Allow-Origin', '*').type('text/vtt').send(await res.text());
    } catch (error) {
      reply.code(502).send({ error: (error as Error).message });
    }
  });

  app.get('/proxy/check', async (request: FastifyRequest) => {
    const target = (request.query as Record<string, string | undefined>).u;
    if (!target) return { ok: false, error: 'u is required' };
    const res = await proxyFetch(target);
    return { ok: res.status === 200, status: res.status, type: res.type };
  });
}
