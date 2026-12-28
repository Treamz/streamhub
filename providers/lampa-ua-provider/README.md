# lampa-ua provider

Ukrainian sources from [lampa-ua](../../../lampa-ua) inside StreamHub: AnimeON and
the eight DLE sites (UAKino, UASerials, UAFlix, Eneyida, UAFilm, Kinotron,
AniTube, AnimeUA).

The engine is not rewritten. `vendor/` holds lampa-ua's `online.js` and
`stremio/{server,egress,animeon-catalog}.js` as they are; `src/index.ts` runs
the addon's server on loopback, turns the canonical `POST /query` into its
`/stream/{type}/{id}.json` call and maps the Stremio answer back to canonical
streams. Fixes go into lampa-ua, then:

```sh
npm run sync        # copies the files from ../../../lampa-ua, writes vendor/VERSION
npm run build
```

## Endpoints

- `POST /query` — `imdb` (the engine finds a title from a card: IMDb →
  names, year, type). `season`/`episode` for series. A bare `query` returns
  nothing.
- `POST /query` with `id` (`animeon:{id}[:{ep}]`, `kitsu:{id}[:{ep}]`) — streams for a title from the
  catalogs below.
- `GET /catalogs`, `POST /catalog`, `POST /meta` — the engine's AnimeON rows (new episodes, popular,
  ongoing, best, films, search; genres and paging) and cards with episodes, in Core's catalog contract.
- `GET /play/{token}` — resolves one stream when the player opens it, 302 to the
  m3u8/mp4. Same route as the lampa-ua addon.
- `GET /health` — includes the engine version and whether the UA exit is on.

## Play links

Stream URLs are `{LAMPA_UA_PUBLIC_URL}/play/{token}` and must be reachable by the
client, so they point at the public lampa-ua addon by default. Tokens carry
everything needed, so any server running the same engine can resolve them. To
resolve them here instead, publish this provider and set `LAMPA_UA_PUBLIC_URL`
to its public address.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4900` | Listen port |
| `LAMPA_UA_PUBLIC_URL` | `https://ua-stremio.treamz.me` | Base of `/play` links |
| `UA_PROXY_URL` | unset | HTTP proxy with a Ukrainian IP. Without it UAKino, UASerials, UAFlix and Eneyida refuse (geo) and only the other sources answer |
| `TMDB_API_KEY` | unset | Better titles; Cinemeta + Wikidata otherwise |
| `LAMPA_UA_SOURCES` | all | Addon config segment selecting sources, as on lampa-ua's `/configure` |
| `STREAM_TIMEOUT_MS` | `6500` | Engine deadline; Core gives each provider 8 s |
| `LAMPA_UA_PROXY_HEADERS` | unset | `1` keeps the engine's `notWebReady` and Ashdi `Referer` hints (they route Stremio through its streaming server and slow the start) |
| `LAMPA_UA_DIR` | `vendor/` | Run against another copy of the engine |

## Checked

- One Piece 1×1 (`tt0388629`): 18 streams (AnimeON, Kinotron); `/play` → 302 to Ashdi m3u8.
- Harry Potter 1 (`tt0241527`) with `UA_PROXY_URL`: 21 streams (UAKino, UAFilm, Eneyida, UAFlix); without it: 0.
