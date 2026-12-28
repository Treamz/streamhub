# Miruro provider

StreamHub source provider for the Miruro anime catalogue (`https://miruro.cx`).

Miruro is a SvelteKit app: every page ships its data as server-rendered
JavaScript (`type:"data",data:{…}` blocks plus `__sveltekit_*.resolve(…)`
chunks) rather than JSON. `src/page-helpers.ts` evaluates that source and pulls
out media, episodes, links and the per-track stream data.

## Endpoints

- `POST /query` — canonical request (`query`, `imdb`, `href`, `season`, `episode`, `year`).
  Returns catalogue items plus streams for the first match.
- `GET /proxy?u=<url>` — HLS pass-through. Miruro's edges (ultracloud / keeply
  style hosts) refuse requests without their `Origin`/`Referer` pair and swap
  hosts often, so manifest and segment URLs are rewritten through this route.
- `GET /subtitles?u=<url>` — VTT pass-through with CORS.
- `GET /health`.

## Streams

- `MIRURO_INCLUDE_DUB=1` asks for the dub track; the default is the `sub`
  track (Japanese audio with soft subs).
- Stream titles look like `Miruro | Sub`, `Megaplay | Sub (HD-2)`; one entry
  per working server.
- Subtitles are attached per stream and served through `/subtitles`.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4700` | Listen port |
| `MIRURO_BASE_URL` | `https://miruro.cx` | Site (domains rotate; check miruro.com for the current list) |
| `MIRURO_USER_AGENT` | Chrome 141 desktop | Browser string used for site and edge requests |
| `MIRURO_CACHE_TTL_MS` | `120000` | Page cache TTL |
| `MIRURO_SEARCH_TTL_MS` | `600000` | Search cache TTL |
| `MIRURO_SEARCH_LIMIT` | `10` | Default result count |
| `MIRURO_INCLUDE_DUB` | unset | Set to `1` to prefer the dub track |

## Notes

- Cloudflare guards the site; the client keeps a cookie jar and re-warms the
  home page on a 403.
- Rows without an IMDb id get one resolved through Cinemeta so the Lampa
  adapter (which looks streams up by IMDb) still works.
