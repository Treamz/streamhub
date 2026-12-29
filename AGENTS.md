# StreamHub – Architecture & Agent Instructions

You are an autonomous coding agent working on **StreamHub**.

## Current Components (Variant B)
- `core/` — API gateway (Fastify, TS). Exposes canonical `POST /query`, fans out to providers (env `PROVIDERS`, comma-separated). Health: `GET /health`. Per-provider timeout 8s.
  - Straight-through episode numbers: a series request for S1E{n} past the end of Cinemeta's season 1 is turned into the season and episode it falls on (S1E60 → S3E12 for The Apothecary Diaries), from Cinemeta's episode counts (cached 12 h, env `CINEMETA_URL`). Providers always get Cinemeta's numbering.
  - Swagger/OpenAPI available at `/docs` (also `/docs/json`).
- Modules on other servers and per-user modules:
  - Every provider takes `PROVIDER_KEY`: when set, `/query`, `/catalogs`, `/catalog`, `/meta` answer only with `Authorization: Bearer <key>` (401 otherwise); `/health` and the signed media routes stay open. A provider may then run on another server (`deploy/module/deploy-module.sh <provider> user@host [domain]`: its own compose, Caddy HTTPS with a domain, `.env` with the key made once) and is listed in `PROVIDERS` as `URL/query#KEY` (the fragment is the key, never sent).
  - Users add their own modules on the settings page (address + optional key, up to 5). Core takes `modules: [{url, key}]` on `/query`, `POST /catalogs`, `/catalog`, `/meta`, and checks one with `POST /modules/check`. A module's catalog and source ids are namespaced `u{6 hex of sha1(base)}~id` (`core/src/modules.ts`: `nsId`, `splitNs`); Core strips the prefix when it calls the module. A module that declares no sources is always asked. Calls to user addresses go through `userFetch`/`callTarget` with an undici Agent whose lookup refuses private, loopback, link-local and CGNAT addresses at connect time (IP literals and `localhost`/`.local`/`.internal` are refused before), no redirects, 8 s, 5 MB; `MODULES_ALLOW_PRIVATE=1` lifts the address check for local development.
  - The adapter saves a configuration with modules in `CONFIG_DIR` (`src/store.ts`, one JSON file per content hash, 12-char base62 id; VPS volume `streamhub-configs`) via `POST /configure/save`; the manifest link is `/c=<id>/manifest.json` (`resolveConfig` in `src/config.ts`; keys given beside `c=` override the saved ones). `POST /configure/check` forwards to Core's `/modules/check`.
- Providers (source modules, no public endpoints unless keyed): `providers/` is the private submodule Treamz/streamhub-providers (git submodule; clone with `--recurse-submodules`). Change a provider there, commit and push it, then commit the new pointer here (`git add providers`); `deploy/deploy.sh` ships the commit the pointer names, archived from the local checkout, and refuses an unpushed or dirty submodule.
  - `examples/sample-provider/` — mock data for Matrix/John Wick, `POST /query`, health `/health`. The only provider in this repository.
  - `providers/rezka-provider/` — scrapes rezka (default mirror `https://rezkaproxy.treamz.me`). Env: `REZKA_BASE_URL`, `REZKA_USER_AGENT`. Streams parsed from player config. IMDb-only requests are resolved to a title via Cinemeta; series episodes come from `/ajax/get_cdn_series/`. Premium voices (`b-prem_translator`), premium qualities (`pjs-prem-quality`, "1080p Ultra") and the one-minute "go Premium" clip (`zrkms.mp4`, or a playlist under 3 min) are skipped: the first free voice is fetched instead (`get_movie` / `get_stream`). CDN links are bound to the fetching IP, so with `REZKA_PUBLIC_URL` set they go through the provider's `/hls?u=` route (deploy/docker-compose.vps.yml publishes it as `/rezka/hls`).
  - `providers/kodik-provider/` — fetches from Kodik API (`KODIK_TOKEN`, optional `KODIK_API_URL`). Supports imdb/kinopoisk/title search, with episodes/seasons when provided.
  - `providers/miruro-provider/` — Miruro (anime in English, sub and dub). Port 4700. HLS and subtitles go through its `/proxy` and `/subtitles`; `MIRURO_PUBLIC_URL` is their public base (VPS: `https://STREMIO_HOST/miruro`).
  - `providers/sweetfox-provider/` — SweetFox (sweetfox.st), four of its servers: Vidora (`src/vidora.ts`, stream.hls.lol/mbox, direct MP4s, nothing proxied), VidRift (`src/vidrift.ts`, `embedMeta.bigbangUrl` from the embed page, direct HLS), Jennifer (cinezo's punkflix: up to 4K, all audio tracks; only playlists and subtitles go through `/hls`, `/sub`) and VidSrc (vsembed chain in `src/vidsrc.ts`: WASM-decrypted `stream_urls`, IP-bound token; playlists and segments go through `/vs`, which cuts the JPEG put in front of each segment and only opens URLs it signed). Port 5100. `SWEETFOX_PUBLIC_URL` (VPS: `https://STREMIO_HOST/sweetfox`), `SWEETFOX_SECRET`, `TMDB_API_KEY`.
  - `providers/anikoto-provider/` — Anikoto (anikototv.bz), anime in English, sub and dub. Plays megaplay.buzz by AniList id (`/stream/ani/{id}/{ep}/{sub|dub}` → `getSourcesNew` → AES-CBC `enc` with the key from megaplay's `e1-player.min.js`, `src/megaplay.ts`). IMDb (Cinemeta numbering) and `kitsu:` ids → AniList with Fribb's anime-lists, split cours walked with AniList episode counts, one-entry long runners get Cinemeta's absolute number (`src/mapping.ts`). The CDN wants megaplay's Referer, so playlists, segments and subtitles go through its signed `/hls`. Port 5200. `ANIKOTO_PUBLIC_URL` (VPS: `https://STREMIO_HOST/anikoto`), `ANIKOTO_SECRET`.
  - `providers/cinejoy-provider/` — Cinejoy (cinejoy.pk), English, by TMDB id, servers Light/Nebula/Solara/Polaris. Its API (`api2.wing.st/g`) takes a body sealed by `crush.wasm` `seal_request` (JSON `{path: "/{Server}/movie|series", payload: {tmdb, season?, episode?}}` + 44 random bytes → responseKey 32 | keyId 1 | ephemeral key 65 | body) and answers AES-256-GCM (iv 12, AAD `lumen-gate-v2`|0|2|keyId|ephemeral key), see `src/lumen.ts`. Servers in `CINEJOY_PROXY` (default Light, Nebula) go through its signed `/hls` (video included; detects playlists by `#EXTM3U`, segments by first byte), the rest are direct. Port 5300. `CINEJOY_PUBLIC_URL` (VPS: `https://STREMIO_HOST/cinejoy`), `CINEJOY_SECRET`, `TMDB_API_KEY`.
  - `providers/huhu-provider/` — HUHU.TO (huhu.to), films and series, mostly German dubs plus some English and French, from file hosts. HUHU.TO speaks its own "mhub" addon protocol (`/mhub-addon.json`): `GET /vod/source/video/imdb:tt…[:s:e].json` lists file-host pages, `GET /vod/resolve?url=` turns one into a stream through `clientFetch` hops the provider makes itself (`POST /vod/client-fetch` with the fetched page), see `src/huhu.ts`. VOE, Vidsonic, dood.yt and Veev resolve from the VPS; dood.to (playmogo) and Supervideo refuse datacenter addresses (403), Vidoza, Filemoon and Streamtape HUHU.TO can't resolve. `/query` resolves all links at once within `HUHU_QUERY_BUDGET_MS` (6.5 s) and lists the live ones (host · language · quality); streams are signed `/play/index.m3u8|video.mp4?e=<page>` links that resolve again when played (cached 20 min), and playlists, segments and files go through signed `/hls/<name>` (VOE binds its URLs to the resolving address and wants the playlist's token on bare segment names; Vidsonic wants its Referer). Port 5500. `HUHU_PUBLIC_URL` (VPS: `https://STREMIO_HOST/huhu`), `HUHU_SECRET`, `HUHU_URL`. A second source rides on it: **Flemmix** (flemmix.mobi, French VF / VOSTFR, `src/flemmix.ts`): page found by French and original title (TMDB fr-FR, `TMDB_API_KEY`) and year or season (one page per season); search needs the `h_check` cookie and browser headers (`Accept-Language`, `Sec-Fetch-Site`) or LiteSpeed answers 403; players are `data-v="fx1_…"` tokens (films: main block VF, `.vostfr-links` VOSTFR; series: `.epNvf` / `.epNvs`) turned into embeds by `POST /ajax_player.php`, which gives dead decoys unless the body carries the key and signature (k, s, t) that the page's obfuscated head script adds; that script is run in an empty `vm` context with its stubs defined inside, only a string comes out. VOE (any mirror, rewritten to voe.sx) goes through HUHU.TO's resolver; Vidmoly, Streamc (lumacdn), Uqload, Filelions and StreamWish pages are read by `src/hosts.ts` (direct or p,a,c,k,e,d-packed links, playlist must answer #EXTM3U); Vidara through its POST /api/stream; Doodstream (playmogo) is skipped. Sources `huhu` and `flemmix`, `FLEMMIX_URL`.
  - `providers/cloudstream-provider/` — CloudStream extensions as sources (Kotlin on the JVM, not Node). Reads trusted `repo.json` repositories (`CLOUDSTREAM_REPOS`, plus ones added through its Bearer `CLOUDSTREAM_ADMIN_KEY` admin routes, `deploy/cloudstream-repo.sh`), downloads each `.cs3`, checks its sha256, converts `classes.dex` with dex2jar (`dontSanitizeNames`) and loads it with the CloudStream library's JVM build (JitPack, pinned); Android stubs for `Base64`, `Log`, `Context`, `Plugin`. Each MainAPI is a source `cs-<name>` with `languages`, `kinds`, `defaultOff: true`. `/query`: Cinemeta + TMDB (title in the plugin's language) → plugin `search` → match by title and year → `load` → episode (season/number, absolute number, or the n-th same-name title on anime sites) → `loadLinks` within 6.5 s, the rest cached for the next request. Streams are signed `/play` tokens (source + episode page + link) re-resolved when stale; playlists, segments, files, subtitles through signed `/hls` with the plugin's headers. Plugins needing CloudflareKiller/WebView or Android settings/accounts are not loaded (`/admin/status` says why). Port 5600, volume `/data`, `CLOUDSTREAM_PUBLIC_URL` (VPS: `https://STREMIO_HOST/cs`), `CLOUDSTREAM_SECRET`, `TMDB_API_KEY`. Details in its README.
  - `providers/anime-provider/` — anime catalogs that belong to no source: `anime-new` (episodes aired in the last two weeks, newest first), `anime-trending`, `anime-season`, `anime-top` (series) and `anime-movies` (movie), from AniList's GraphQL API, genre and skip extras. Every title carries its IMDb id (Fribb's anime-lists; titles without one are dropped, seasons sharing one are listed once), so Stremio opens Cinemeta's card and every source answers its streams. Cached in memory (15 min to 12 h). No streams, no sources. Port 5400, internal; first in `PROVIDERS` so its rows come first on the board.
  - `providers/lampa-ua-provider/` — runs the lampa-ua engine (vendored `online.js` + `stremio/server.js`, refreshed with `npm run sync`) for AnimeON and eight UA DLE sites. Streams by IMDb or by `animeon:`/`kitsu:` id; serves the AnimeON catalogs and cards (`/catalogs`, `/catalog`, `/meta`). Streams are `{LAMPA_UA_PUBLIC_URL}/play/{token}` links (default the public lampa-ua addon). Env: `UA_PROXY_URL` (UA exit for geo-locked sites), `TMDB_API_KEY`, `LAMPA_UA_SOURCES`. Port 4900. Do not edit `vendor/`; fix lampa-ua and sync.
  - `providers/ru-provider/` — RU balancers by IMDb id, three sources: `collaps` (`src/collaps.ts`: `{host}/embed/imdb/tt…` on `RU_COLLAPS_HOSTS`, every voice an audio track of one master, one stream per film or episode, `/play` names the tracks after the voices, `cc` VTT subtitles; segments bound to the embed's UA; `*.interkh.com` is a DNAME to `showvid.ws` that systemd-resolved sometimes misses, so a failed lookup is retried, then tried under `RU_DNS_ALIASES`), `hdvb` (`src/hdvb.ts`: apivb.com by Kinopoisk id → iframe → `POST vid11.{href}/playlist/{file}.txt` with its csrf key; series from the JSON tree; HDVB answers several translations with one file, so one stream per `/vod/<hash>/`; URLs IP-bound, master ~1 h, segments ~3 h) and `vkvideo` (`src/vk.ts`, `defaultOff`, films only: anonymous token, `catalog.getVideoSearchWeb2` by Russian title and year, filtered like Lampac's VkMovie, at most 3, best mp4 up to 1080p). IMDb → Kinopoisk id and titles via api.bhcesh.me, Alloha, Kodik (`KODIK_TOKEN`), TMDB (`src/ids.ts`, 24 h). `/query` within `RU_QUERY_BUDGET_MS` (6.5 s); streams are signed `/play` tokens re-resolved when played; playlists, segments, files and subtitles through signed `/hls` with a fixed browser UA. Port 5800. `RU_PUBLIC_URL` (VPS: `https://STREMIO_HOST/ru`), `RU_SECRET`, `TMDB_API_KEY`. Details in its README.
- Adapters (client-facing, transform only):
  - `adapters/stremio-adapter/` — Stremio addon proxying core. Endpoints: `/manifest.json` (catalogs and id prefixes come from Core `GET /catalogs`, cached 10 min), `/catalog/:type/:id[/:extra].json` (provider catalogs via Core `/catalog`; `streamhub-any` = search through `/query`), `/meta/:type/:id.json` (Core `/meta`), `/stream/:type/:id.json` (`tt…[:s:e]` via `imdb`, any other id via `id`). Health `/health`. Env: `CORE_URL` (default `http://core:8080`), `STREMIO_ID`, `STREMIO_NAME`, `PORT`.
    - Per-user configuration as in Torrentio: every route also works under `/{config}/…`, config = `key=value|key=value` (`sources=animeon,rezka` (omitted = the default set: every source not `defaultOff`), `order=rezka,animeon` (source priority for `sort=source`: streams ordered by their `sourceId` in this order, unlisted sources after, in the default order), `catalogs=animeon-new,…|none`, `qualityfilter=2160p,1080p,720p,480p,unknown`, `sort=source|quality`, `realdebrid=KEY`); parse/serialise in `src/config.ts`. `/configure` (and `/{config}/configure`, `/` redirects there) is the settings page: a React 19 + Tailwind v4 app in `web/` (Vite, built into `dist/web` by `npm run build`) made of the Liquid Glass components, copied verbatim into `web/src/components/liquid-glass/` (do not edit them: the look depends on their constants; Switch, Checkbox, GlassTabs, GlassButton, GlassButtonGroup). `src/configure-page.ts` inlines the page state (`<script id="streamhub-state">`) into the built `index.html`, serves the built files under `/ui/*` and the state as `/configure.json` (for `npm run dev:web`). English by default, switchable to Ukrainian or Russian in the header, remembered in the browser or forced with `?lang=en|uk|ru`; all texts, source descriptions, group and AnimeON catalog names are in `web/src/i18n.ts`, built from Core `GET /catalogs` (`providers[].sources`, catalogs). Sources: a search field (name, id, description), filter chips by language (from the sources' `languages`, flag + name from `Intl.DisplayNames`), by kind (movies / series / anime) and "only on", "turn on / off shown" and an "N of M on" counter; groups (one per multi-source provider, the single-source ones together, each user module) collapse and have a group switch; a group with more than 12 sources or all `defaultOff` starts collapsed, any filter opens them. The Sorting panel holds the sort mode and, for `sort=source`, the priority list of the enabled sources (drag handle with pointer events, up/down buttons for touch and TV, "default order"), written as the shortest `order=` that gives it. `sources` goes to Core; quality filter, sort and order are applied in the adapter. The old `?debridProvider=&debridToken=` query still works.
    - Helper endpoint `/stremio/configure` builds a `stremio://` install link with supplied `debridProvider`/`debridToken` query params.
  - `adapters/lampa-adapter/` — serves the Lampa plugin (`/online_mod.js`, also as `/plugin.js`) and `/streams` (imdb or query, season, episode, type) proxying to Core, each stream split into `site`, `voice`, `player`, `quality`. The plugin (`static/online_mod.js`, ES5) copies the look of lampa-ua's «Українські джерела»: online_prestige cards scoped to `.shub_online`, Source / Filter bar (site; season, voice), TMDB episode cards with watch progress, a continue row, remembered site and voice played on Enter, the season queued in the player. Its own section in Lampa's settings (sources from `/streams/sources`, stream order, My modules checked through `/streams/check`); it asks `POST /streams` with `sources` and `modules`. Details in `lampa-adapter.md`.
- Docker: `docker-compose.yml` runs core + providers + stremio adapter. Ports exposed: core 8080, sample-provider 4000, rezka-provider 4100, kodik-provider 4400, miruro-provider 4700, lampa-ua-provider 4900, sweetfox-provider 5100, anikoto-provider 5200, cinejoy-provider 5300, anime-provider 5400, huhu-provider 5500, cloudstream-provider 5600, ru-provider 5800, vidup-provider 5900, stremio-adapter 7010 (container 7000), lampa-adapter 7011.
  - `docker-compose.prod.yml` adds Traefik with HTTPS + host routing (env: `CORE_HOST`, `STREMIO_HOST`, `LAMPA_HOST`, `ACME_EMAIL`).
  - `docker-compose.dev.yml` runs all services with bind mounts and `nodemon` (`npm run dev`), avoiding image rebuilds during development.

## Deployment
- VPS: `deploy/docker-compose.vps.yml` behind the shared Traefik there, deployed with `STREAMHUB_VPS=root@<ip> deploy/deploy.sh` (ships the committed HEAD plus the `providers/` submodule commit it points at; providers changed inside the submodule are the ones rebuilt). It rebuilds and restarts only the services whose directory changed since the deployed `REVISION` (a restart cuts every stream proxied through that service: Traefik answers 404 while it is down); a change to the compose file or other shared files redeploys everything, and `ALL=1` forces it. Secrets live in `/opt/streamhub/.env` on the VPS.
- Public domain `streamhub.treamz.me` = Cloudflare Worker `deploy/worker/` (secrets `STREMIO_URL`, `LAMPA_URL`): `/plugin.js`, `/online_mod.js`, `/streams` → Lampa adapter, the rest → Stremio adapter.

## Dev notes
- Dev scripts use `nodemon` to watch `src/` (and `static/` for Lampa). Start dev stack: `docker compose -f docker-compose.dev.yml up core stremio-adapter lampa-adapter rezka-provider kodik-provider miruro-provider lampa-ua-provider sweetfox-provider anikoto-provider cinejoy-provider huhu-provider`.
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
- Optional, for providers that can list content: `GET /catalogs`, `POST /catalog`, `POST /meta` (see "Catalogs and metadata" below). Core discovers them; a provider without them answers 404 and is skipped.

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
  "limit": 10,
  "id": "animeon:1525:3"
}
```
`id` is a provider's own id. When it is sent without `query`/`imdb`, Core sends the request only to providers whose `stream.idPrefixes` match it.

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
      "source": "sample-provider",
      "sourceId": "rezka"
    }
  ],
  "providerErrors": { "provider-url": "error (optional)" }
}
```

### Catalogs and metadata
Provider side (each optional; `{base}` = the provider's `/query` URL without `/query`):
- `GET {base}/catalogs` → `{ "catalogs": [{ "id", "type": "movie|series", "name", "extra": [{ "name": "search|genre|skip", "isRequired"?, "options"? }] }], "meta": { "idPrefixes": ["animeon:"] }, "stream": { "idPrefixes": ["animeon:", "kitsu:"] } }`
- `POST {base}/catalog` `{ "type", "id", "search"?, "genre"?, "skip"? }` → `{ "items": Item[] }`
- `POST {base}/meta` `{ "type"?, "id" }` → `{ "meta": Item & { "videos": [{ "id", "title", "season", "episode", "released"?, "overview"?, "thumbnail"? }] } | null }`

Item may carry, besides the fields above, `background`, `overview`, `genres`, `releaseInfo`, `runtime`, `website`.

Capabilities may also carry `"provider": { "id", "name" }` and `"sources": [{ "id", "name", "description"?, "anime"?, "languages"?, "kinds"?, "defaultOff"? }]` — the switchable sources (lampa-ua: its nine sites; huhu: huhu and flemmix; rezka, kodik, miruro, sweetfox, anikoto, cinejoy: one each). `languages`: ISO 639-1 codes (`["uk"]`, `["de","en"]`); `kinds`: any of `movie`, `series`, `anime`; `defaultOff: true`: not asked until the user turns it on. Core passes these fields on in `GET /catalogs` `providers[].sources` (checked; a user module keeps at most 50 sources, a built-in provider any number). `QueryRequest.sources` (array of those ids) makes Core call only the providers that declared one of them, each with its own subset; providers that declare no sources are left out once `sources` is set. Without `sources` Core asks the default set: a provider whose sources are all `defaultOff` is not asked, one with some gets `sources` = its other ones, one with none is asked as before.

Core sets `sourceId` on each stream of a `/query` answer: the provider's only source; with several, the one whose name or id equals the stream's `source` (or its first ` · ` part, as lampa-ua names streams), case-insensitive, or a `sourceId` the provider set itself among its declared ones (lampa-ua does, from the engine's bingeGroup); otherwise unset. A user module's ids come namespaced.

Core side: `GET /catalogs` (all catalogs, each with its `provider`, plus `providers[]` with their sources and `metaIdPrefixes`/`streamIdPrefixes`; registry cached 10 min), `POST /catalog` (routed to the provider that declared the catalog), `POST /meta` (routed by id prefix).
