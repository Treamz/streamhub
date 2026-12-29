# StreamHub

StreamHub collects video streams from several sources into one API and serves them to Stremio and Lampa. It covers:
- Ukrainian dubs: AnimeON and eight DLE sites, through the lampa-ua engine;
- HDRezka and Kodik;
- in English: Miruro (anime) and SweetFox (films and series, up to 4K).

A Core API gateway fans every request out to source providers and merges their canonical answers. Client adapters only translate Core's data for their platform. Every part runs as its own container.

```
Stremio ─┐                        ┌─ lampa-ua-provider  (AnimeON, UAKino, UASerials, UAFlix,
         ├─ adapters ─► core ─────┤                       Eneyida, UAFilm, Kinotron, AniTube, AnimeUA)
Lampa  ──┘   (transform)  (fan-out)├─ rezka-provider     (HDRezka)
                                  ├─ kodik-provider     (Kodik API)
                                  ├─ miruro-provider    (Miruro, anime in English)
                                  ├─ sweetfox-provider  (SweetFox, English, up to 4K)
                                  ├─ anikoto-provider   (Anikoto, anime in English)
                                  └─ cinejoy-provider   (Cinejoy, English, up to 4K)
```

## Use it

The public instance is at **https://streamhub.treamz.me**.

### Stremio
- Install: `https://streamhub.treamz.me/manifest.json`. In Stremio go to Add-ons, paste the link and press Install, or open `stremio://streamhub.treamz.me/manifest.json`.
- Settings: https://streamhub.treamz.me/configure (the gear on the installed addon opens the same page). You can choose:
  - which sources to query;
  - which catalogs to show;
  - which qualities to hide;
  - the sort order (by source, or by quality).
  The page builds a personal install link.
- What you get:
  - anime catalogs on the board that belong to no source, first: New episodes, Trending, This season, Top rated, Movies (AniList, IMDb titles, so every source answers their streams);
  - AnimeON catalogs on the board: «Нові серії», «Популярне», «Онгоїнги», «Найкраще», «Фільми», with genres and paging;
  - search over AnimeON and over IMDb titles (TMDB);
  - AnimeON cards with episodes;
  - streams for any IMDb title (`tt…`) and for `animeon:` / `kitsu:` ids.
- After the manifest changes (new catalogs, new settings), reinstall the addon. Stremio keeps the manifest it was installed with.

### Lampa
- Settings → Extensions → Add plugin, then `https://streamhub.treamz.me/online_mod.js`.
- The movie or series card gets an «Онлайн» button. A film shows its streams. A series shows seasons, then episodes, then streams.
- `/plugin.js` is the older minimal plugin without seasons. lampa-ua's own plugin (`online.js`, the «Українські джерела» button) is a separate product and can be installed alongside.

## Components

### Core (`core/`)
Fastify gateway: `POST /query`, `GET /catalogs`, `POST /catalog`, `POST /meta`, `GET /health`, Swagger at `/docs`.
- Providers come from env `PROVIDERS` (their `/query` URLs, comma-separated).
- Each provider gets an 8 s timeout. A provider that fails is reported in `providerErrors`, and the rest of the answer is still returned.

### Providers (`providers/`, private submodule)

The source modules live in the private repository Treamz/streamhub-providers, mounted here as the `providers/` submodule (`git submodule update --init`; see DEVELOPMENT.md). Only `examples/sample-provider` is public.

| Provider | Port | Sources | Notes |
|---|---|---|---|
| `lampa-ua-provider` | 4900 | AnimeON, UAKino, UASerials, UAFlix, Eneyida, UAFilm, Kinotron, AniTube, AnimeUA | Runs the lampa-ua engine as is (see below) |
| `rezka-provider` | 4100 | HDRezka | Scraper, with an HLS route for IP-bound CDN links |
| `kodik-provider` | 4400 | Kodik | Kodik API (`KODIK_TOKEN`) |
| `miruro-provider` | 4700 | Miruro | Anime in English. HLS goes through its `/proxy`, published on the VPS as `/miruro/proxy` (`MIRURO_PUBLIC_URL`) |
| `sweetfox-provider` | 5100 | SweetFox | English, up to 4K. Four of its servers: Vidora (direct MP4s, English sub and dub for anime), VidRift (direct HLS), Jennifer (punkflix; only playlists and subtitles go through `/sweetfox/hls` and `/sweetfox/sub`, video comes from the CDN) and VidSrc (vsembed; playlists and video go through `/sweetfox/vs`, because its tokens are bound to the server's IP). See [its README](providers/sweetfox-provider/README.md) |
| `anikoto-provider` | 5200 | Anikoto | Anime in English, Japanese audio with subtitles and English dub, from Anikoto's megaplay player by AniList id. IMDb and `kitsu:` ids are mapped with Fribb's anime-lists. Playlists, video and subtitles go through `/anikoto/hls` (the CDN wants megaplay's Referer). See [its README](providers/anikoto-provider/README.md) |
| `cinejoy-provider` | 5300 | Cinejoy | English, up to 4K, four servers: Light (4K, HEVC), Nebula, Solara and Polaris (many subtitles). Cinejoy's API answers through an encrypted envelope sealed by its own WASM, run in Node. Light and Nebula go through `/cinejoy/hls` (Light needs Cinejoy's Origin; both are cut by SNI on some home networks), Solara and Polaris are direct. See [its README](providers/cinejoy-provider/README.md) |
| `anime-provider` | 5400 | AniList | Anime catalogs that belong to no source: new episodes, trending, this season, top rated, movies. Titles carry IMDb ids (Fribb's anime-lists), so Cinemeta shows the card and every source answers. No streams. See [its README](providers/anime-provider/README.md) |
| `sample-provider` | 4000 | mock | Development only, in `examples/sample-provider` |

**lampa-ua-provider.**
- `vendor/` holds lampa-ua's `online.js` and `stremio/{server,egress,animeon-catalog}.js` unchanged. Fix the engine in lampa-ua, then run `npm run sync && npm run build`.
- Streams: by IMDb, or by `animeon:` / `kitsu:` id.
- A bare title query returns TMDB cards with IMDb ids; without `TMDB_API_KEY` it uses Cinemeta.
- Also serves the AnimeON catalogs and cards.
- Stream URLs are `{LAMPA_UA_PUBLIC_URL}/play/{token}` (default `https://ua-stremio.treamz.me`), resolved when the player opens them.
- Env:
  - `UA_PROXY_URL`: Ukrainian exit for UAKino, UASerials, UAFlix and Eneyida, which refuse other IPs;
  - `TMDB_API_KEY`;
  - `LAMPA_UA_SOURCES`;
  - `LAMPA_UA_PROXY_HEADERS=1`: keeps the engine's `notWebReady` and Ashdi `Referer` hints. They make Stremio route video through its streaming server, which starts slowly.
- More in [providers/lampa-ua-provider/README.md](providers/lampa-ua-provider/README.md).

**rezka-provider.**
- IMDb requests are turned into title and year through Cinemeta, because rezka cannot search by IMDb id.
- Series episodes come from `/ajax/get_cdn_series/`.
- CDN links only open from the IP that fetched the page. With `REZKA_PUBLIC_URL` set, they go through the provider's `/hls?u=` route; on the VPS it is published as `/rezka/hls`.
- On the VPS, `REZKA_BASE_URL` is `https://hdrezka.me`. The other mirrors put film pages behind an Anubis anti-bot check.

**kodik-provider.**
- API at `https://kodik-api.com`. The old `kodikapi.com` is gone.
- The token is masked in logs.
- A title search keeps only rows whose title contains the query.

### Adapters (`adapters/`)

**`stremio-adapter`**
- Manifest, catalogs, meta and streams, all built from Core.
- Per-user settings work as in Torrentio: every route also works under `/{config}/…`. The config is `key=value|key=value`:

  | Key | Values |
  |---|---|
  | `sources` | Source ids, e.g. `animeon,uakino,rezka` (default: all) |
  | `catalogs` | Catalog ids, or `none` (default: all) |
  | `qualityfilter` | Qualities to hide: `2160p`, `1080p`, `720p`, `480p`, `unknown` |
  | `sort` | `source` (default) or `quality` |
  | `realdebrid` | A key, for magnet links |

  Example: `https://streamhub.treamz.me/sources=uakino,rezka|sort=quality/manifest.json`.
- The settings page is `/configure`: a React app in `adapters/stremio-adapter/web/` built from the [Liquid Glass](https://github.com/bilalgursen/liquid-glass) components (WebGL2 glass, copied verbatim into `web/src/components/liquid-glass/`), Vite and Tailwind v4. `npm run build` builds it into `dist/web`; the adapter inlines the page state into its `index.html` and serves the files under `/ui/`. `npm run dev:web` runs it live against an adapter on `localhost:7010` (`ADAPTER_URL`), which answers `/configure.json`.

**Modules on other servers.**
- Any provider can run on its own server: `deploy/module/deploy-module.sh <provider> root@host [domain]`. It copies the provider, starts it with Docker (with a domain, behind Caddy over HTTPS), makes a random `PROVIDER_KEY` and prints the address and key. Tokens it needs (`KODIK_TOKEN`, `TMDB_API_KEY`, `UA_PROXY_URL`…) go into `/opt/streamhub-<provider>/.env` on that server.
- Plug it in for everyone in Core's `PROVIDERS` as `https://host/query#KEY`, or for yourself on the settings page under "Your modules" (address and key). Your modules are saved on the server and the install link becomes short: `/c=<id>/manifest.json`.
- Core only reaches public addresses for user modules (no `localhost`, `10.*`, `172.16–31.*`, `192.168.*`, link-local or CGNAT, checked at connect time), follows no redirects and stops at 8 s and 5 MB.

**`lampa-adapter`**
- Serves `/plugin.js`, `/online_mod.js` and `/streams?imdb=&query=&season=&episode=`. See [lampa-adapter.md](lampa-adapter.md).

## Canonical API

The full contract is in [AGENTS.md](AGENTS.md). In short:

```json
// POST /query
{ "imdb": "tt0133093", "type": "movie|series|any", "year": 1999, "season": 1, "episode": 2,
  "query": "Matrix", "id": "animeon:1525:3", "sources": ["uakino", "rezka"], "limit": 10 }
// →
{ "items": [{ "id", "title", "type", "year", "imdb", "poster", "overview" }],
  "streams": [{ "id", "title", "url", "quality", "source", "subtitles", "behaviorHints" }],
  "providerErrors": { "<provider url>": "error" } }
```

- `id` is a provider's own id. Core sends it only to the providers that declared its prefix.
- `sources` limits the request to the providers that declared those sources.
- Optional provider routes: `GET /catalogs` (catalogs, id prefixes, provider name, switchable sources), `POST /catalog`, `POST /meta`. Core discovers them and skips providers that answer 404.

## Run locally

Requires Node.js 20 or newer (lampa-ua-provider uses Node 22 in Docker) and Docker Compose v2.

```bash
docker compose up --build                     # baseline stack
docker compose -f docker-compose.dev.yml up core stremio-adapter lampa-adapter \
  rezka-provider kodik-provider miruro-provider lampa-ua-provider   # live reload
```

`.env` in the repo root (not committed) is for `KODIK_TOKEN`, `UA_PROXY_URL`, `TMDB_API_KEY`.

| URL | What |
|---|---|
| http://localhost:8080/docs | Core Swagger |
| http://localhost:7010/configure | Stremio settings page |
| http://localhost:7010/manifest.json | Stremio manifest |
| http://localhost:7011/online_mod.js | Lampa plugin |
| http://localhost:4900/health | lampa-ua provider (engine version, TMDB, UA exit) |

Ask Core directly:

```bash
curl -s -X POST localhost:8080/query -H 'Content-Type: application/json' \
  -d '{"imdb":"tt0388629","type":"series","season":1,"episode":1}'
```

## Deploy

- **VPS:** `deploy/docker-compose.vps.yml` runs behind the Traefik that already serves that host (network `addon_torrentio-network`, resolver `letsencrypt`). `STREAMHUB_VPS=root@<ip> deploy/deploy.sh` ships the committed `HEAD` to `/opt/streamhub` and rebuilds. Secrets live in `/opt/streamhub/.env`, created by hand: `STREMIO_HOST`, `LAMPA_HOST`, `UA_PROXY_URL`, `TMDB_API_KEY`, `KODIK_TOKEN`, `KODIK_API_URL`.
- **Domain:** `streamhub.treamz.me` is the Cloudflare Worker in `deploy/worker/`. It sends `/plugin.js`, `/online_mod.js` and `/streams` to the Lampa adapter and everything else to the Stremio adapter. The VPS addresses are Worker secrets `STREMIO_URL` and `LAMPA_URL`. Update it with `cd deploy/worker && npx wrangler deploy`.
- **Generic prod:** `docker-compose.prod.yml` brings its own Traefik with HTTPS subdomains (`CORE_HOST`, `STREMIO_HOST`, `LAMPA_HOST`, `ACME_EMAIL`), for a host where ports 80 and 443 are free.

## Roadmap
- Lampa adapter: AnimeON catalogs, source settings, and an IMDb lookup by TMDB id for series cards that carry none.
- Rezka: a fallback when `hdrezka.me` also goes behind Anubis.
- SweetFox: vidup would need a headless browser (its player runs in a bytecode VM).
- Contract tests between Core and providers; rate limiting and observability.
