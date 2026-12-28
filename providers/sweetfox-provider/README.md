# sweetfox-provider

Streams from [SweetFox](https://sweetfox.st) for StreamHub. Port 5100.

SweetFox has no videos of its own. It embeds third-party players by TMDB id: vidlink, vidora, vsembed, cinezo and others. Most of them hide the stream behind short-lived tokens, WASM and decoy answers. vidlink, for example, answers non-browser clients with links to hosts that do not exist. cinezo's "Jennifer 4K" server (`punkflix.net`) answers a plain JSON per TMDB id, so this provider uses that one.

- `POST /query` takes `{ imdb, type, season, episode }`. It maps IMDb to TMDB (TMDB `/find`, or Cinemeta's `moviedb_id`) and returns one HLS stream: up to 4K, with every audio track in the master playlist, and subtitles when punkflix has them.
- `GET /hls?u=` serves punkflix playlists. They only open with a browser User-Agent and cinezo's Referer. The segment links in them point straight at the CDN, which needs no headers, so video does not pass through this server.
- `GET /sub?u=` does the same for subtitles.
- `GET /catalogs` declares one switchable source, `sweetfox`.
- Only `*.punkflix.net` URLs are proxied.

| Env | Default | |
|---|---|---|
| `SWEETFOX_PUBLIC_URL` | `http://localhost:5100` | Where clients reach `/hls` and `/sub` (on the VPS: `https://STREMIO_HOST/sweetfox`) |
| `TMDB_API_KEY` | unset | IMDb → TMDB; without it Cinemeta is used |
| `PUNKFLIX_URL` | `https://punkflix.net` | |
| `SWEETFOX_TIMEOUT_MS` | `6000` | Per upstream request |

Links expire after about 4 hours (`expires_in_sec` in the punkflix answer), so they are fetched again on every request.

Other cinezo servers, checked 2026-12-28:
- Zendaya (`proxy.yenime.net`) answers 410.
- Sadie (`proxy1.flikhub.net`) is behind a Cloudflare block.
- Berlin adds advertising subtitles.
