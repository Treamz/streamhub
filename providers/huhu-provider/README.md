# huhu-provider

HUHU.TO (huhu.to): films and series by IMDb id, mostly German dubs plus some English and
French, from file hosts (VOE, Vidsonic, Doodstream, Veev).

## How HUHU.TO works
Its web app loads addons in its own "mhub" protocol. `https://huhu.to/mhub-addon.json` lists
three: `./vod` (films and series), `./live`, `./subtitle`. The provider uses `./vod`:

- `GET /vod/source/video/imdb:tt1375666.json` (films), `…/imdb:tt0903747:1:1.json` (episodes)
  → `{ sources: [{ url, name: "Server C1", quality?, languages: ["de"] }] }`
- `GET /vod/resolve?url=<file-host page>` → `{ url, format?, headers? }`, or
  `{ clientFetch: { id, url, method, headers } }`: fetch that page and
  `POST /vod/client-fetch { id, status, url, headers, body, encoding }`, repeat.

## Routes
- `POST /query` — resolves every link at once within `HUHU_QUERY_BUDGET_MS` (6500), lists the
  live ones. Source id `huhu`.
- `GET /play/index.m3u8|video.mp4?e=<page>&s=<sig>` — resolves the page again (cached
  `HUHU_RESOLVE_TTL_MS`, 20 min), sends the rewritten master playlist or redirects to `/hls`.
- `GET /hls/<name>?u=&h=&s=` — signed pass-through with the host's Referer (`h`); playlists
  rewritten, segments keep their extension, bare segment names get the playlist's query (VOE).

## Env
`PORT` (5500), `HUHU_PUBLIC_URL`, `HUHU_SECRET` (keep it, or handed-out links break),
`HUHU_URL` (https://huhu.to), `PROVIDER_KEY`.

## Known gaps
dood.to (playmogo) and Supervideo answer 403 to datacenter addresses; Vidoza, Filemoon and
Streamtape HUHU.TO itself can't resolve. Some Doodstream files are HEVC.
