# StreamHub – Architecture & Agent Instructions

You are an autonomous coding agent working on **StreamHub**.

## Current Components (Variant B)
- `core/` — API gateway (Fastify, TS). Exposes canonical `POST /query`, fans out to providers (env `PROVIDERS`, comma-separated). Health: `GET /health`. Per-provider timeout 8s.
  - Swagger/OpenAPI available at `/docs` (also `/docs/json`).
- Providers (source modules, no public endpoints):
  - `providers/sample-provider/` — mock data for Matrix/John Wick, `POST /query`, health `/health`.
  - `providers/rezka-provider/` — scrapes rezka (default mirror `https://rezkaproxy.treamz.me`). Env: `REZKA_BASE_URL`, `REZKA_USER_AGENT`. Streams parsed from player config. IMDb-only requests are resolved to a title via Cinemeta; series episodes come from `/ajax/get_cdn_series/`. CDN links are bound to the fetching IP, so with `REZKA_PUBLIC_URL` set they go through the provider's `/hls?u=` route (deploy/docker-compose.vps.yml publishes it as `/rezka/hls`).
  - `providers/eneyida-provider/` — scraper for eneyida (default `https://eneyida.tv`). Env: `ENEYIDA_BASE_URL`, `ENEYIDA_USER_AGENT`. Tries search + detail, extracts streams from common player patterns. Not in `PROVIDERS` by default (replaced by lampa-ua-provider).
  - `providers/uaflix-provider/` — scraper for uafix/uaflix (default `https://uafix.net`). Env: `UAFLIX_BASE_URL`, `UAFLIX_USER_AGENT`. Parses search, iframes (Ashdi/m3u8), supports season/episode when JSON is present. Not in `PROVIDERS` by default (replaced by lampa-ua-provider).
  - `providers/uaserial-provider/` — scraper for UASerial (default `https://uaserial.tv`). Env: `UASERIAL_BASE_URL`, `UASERIAL_USER_AGENT`. Uses search-ajax, parses detail + iframe PlayerJS/hdvb configs; supports season/episode and multiple voices. Not in `PROVIDERS` by default (replaced by lampa-ua-provider).
  - `providers/kodik-provider/` — fetches from Kodik API (`KODIK_TOKEN`, optional `KODIK_API_URL`). Supports imdb/kinopoisk/title search, with episodes/seasons when provided.
  - `providers/lampa-ua-provider/` — runs the lampa-ua engine (vendored `online.js` + `stremio/server.js`, refreshed with `npm run sync`) for AnimeON and eight UA DLE sites. IMDb-only. Streams are `{LAMPA_UA_PUBLIC_URL}/play/{token}` links (default the public lampa-ua addon). Env: `UA_PROXY_URL` (UA exit for geo-locked sites), `TMDB_API_KEY`, `LAMPA_UA_SOURCES`. Port 4900. Do not edit `vendor/`; fix lampa-ua and sync.
- Adapters (client-facing, transform only):
  - `adapters/stremio-adapter/` — Stremio addon proxying core. Endpoints: `/manifest.json`, `/catalog/:type/:id.json` (requires `search` query), `/stream/:type/:id.json` (imdb ids). Health `/health`. Env: `CORE_URL` (default `http://core:8080`), `STREMIO_ID`, `STREMIO_NAME`, `PORT`.
    - Stremio manifest is configurable: behaviorHints.configurable, config keys `debridProvider` (`none|realdebrid`) and `debridToken`. `/stream` uses these query params to optionally debrid magnet links via Real-Debrid.
    - Helper endpoint `/stremio/configure` builds a `stremio://` install link with supplied `debridProvider`/`debridToken` query params.
  - `adapters/lampa-adapter/` — serves Lampa plugins (`/plugin.js`, `/online_mod.js`) и `/streams` (imdb + optional season/episode) proxying to core; health `/health`. Подробнее в `lampa-adapter.md`.
    - `online_mod.js` сейчас упрощён: кнопка «Онлайн», поддержка фильмов/сериалов (сезоны/серии), mock-стримы; без балансеров/RCH.
- Docker: `docker-compose.yml` runs core + providers + stremio adapter. Ports exposed: core 8080, sample-provider 4000, rezka-provider 4100, kodik-provider 4400, miruro-provider 4700, lampa-ua-provider 4900, stremio-adapter 7010 (container 7000), lampa-adapter 7011. The old eneyida/uaflix/uaserial providers keep their code but are not in compose or `PROVIDERS`.
  - `docker-compose.prod.yml` adds Traefik with HTTPS + host routing (env: `CORE_HOST`, `STREMIO_HOST`, `LAMPA_HOST`, `ACME_EMAIL`).
  - `docker-compose.dev.yml` runs all services with bind mounts and `nodemon` (`npm run dev`), avoiding image rebuilds during development.

## Dev notes
- Dev scripts use `nodemon` to watch `src/` (and `static/` for Lampa). Start dev stack: `docker compose -f docker-compose.dev.yml up core stremio-adapter lampa-adapter rezka-provider kodik-provider miruro-provider lampa-ua-provider`.
- Rezka provider accepts `href` or `query`, scrapes detail page to extract streams/subtitles from player config (mirror env-driven).
- Eneyida provider accepts `href` or `query`, scrapes detail page and extracts streams from file/source/data-file patterns.
- Uaflix provider parses search + iframe players (Ashdi/m3u8).
- Kodik provider uses Kodik API (token required), supports imdb/kinopoisk/title.

## Module Rules
### A) Source Providers
Responsibilities:
- Accept canonical QueryRequest.
- Fetch/scrape/resolve content from a specific source.
- Return canonical format (Items + Streams).

Rules:
- Providers MUST NOT expose public endpoints (only internal/core).
- Providers MUST NOT know about clients (Stremio, Lampa, etc.).
- Providers MUST NOT change API schema.
- Endpoint: `POST /query` (+ optional `/health` for ops).

### B) Integration Adapters
Responsibilities:
- Adapt StreamHub canonical API to external client ecosystems.
- Define their own endpoints required by the target platform.
- Call StreamHub Core internally.

Rules:
- Adapters DO NOT fetch content directly.
- Adapters NEVER scrape sources.
- Adapters ONLY transform data.
- Endpoints are adapter-specific.

## Canonical API (Core Contract)

### QueryRequest
```json
{
  "query": "Matrix",
  "imdb": "tt0133093",
  "imdbId": "tt0133093",
  "type": "movie|series|any",
  "year": 1999,
  "season": 1,
  "episode": 2,
  "limit": 10
}
```

### Canonical Response
```json
{
  "items": [
    {
      "id": "tt0133093",
      "title": "The Matrix",
      "type": "movie",
      "year": 1999,
      "imdb": "tt0133093",
      "poster": "https://...",
      "streams": [ /* optional */ ]
    }
  ],
  "streams": [
    {
      "id": "matrix-hd",
      "title": "HD",
      "url": "https://...",
      "quality": "1080p",
      "source": "sample-provider"
    }
  ],
  "providerErrors": { "provider-url": "error (optional)" }
}
```
