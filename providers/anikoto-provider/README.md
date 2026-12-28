# anikoto-provider

Anime in English from [Anikoto](https://anikototv.bz) for StreamHub: Japanese audio with subtitles (up to ten languages) and the English dub. Port 5200.

Anikoto's own pages need a captcha-signed `vrf` for the episode list. Every episode plays in megaplay.buzz, though, and megaplay opens an episode by AniList id, so the site itself is not touched:

1. `megaplay.buzz/stream/ani/{anilist}/{episode}/{sub|dub}` — the player page; its `#megaplay-player` carries the file id (`data-id`). A missing episode answers a page titled "Error".
2. `stream/getSourcesNew?id={file}` — JSON with subtitle tracks and `enc`.
3. `enc` is `{"file": master.m3u8}`, AES-256-CBC with a key and IV that sit in plain text in `lib/e1-player.min.js` (`SOURCE_ENC_KEY`, `SOURCE_ENC_IV`, zero-padded to 32 and 16 bytes). If megaplay changes them, set `MEGAPLAY_KEY` / `MEGAPLAY_IV`.

The player also signs a `token=` for the CDN (HMAC with `CDN_TOKEN_SECRET`, 90 s); the CDN does not check it today, so it is not added.

The CDN (playlists, MPEG-TS segments named `.jpg`/`.js`/`.webp`, VTT subtitles) answers 403 without megaplay's Referer and does not care about the IP. TVs cannot send that header, so `/hls` proxies all of it. **The video goes through this server.** `/hls` only opens URLs it signed (HMAC with `ANIKOTO_SECRET`).

## Ids

`src/mapping.ts` turns the request into an AniList id and episode with [Fribb's anime-lists](https://github.com/Fribb/anime-lists) (loaded at start, refreshed daily):

- `kitsu:{id}:{ep}` — straight to the AniList id.
- IMDb + season (Cinemeta numbering): the entries of that IMDb id with that TVDB season (else TMDB season). Several entries for one season (split cours, e.g. Bleach TYBW) are walked with their episode counts from AniList. A show that is one entry without seasons (One Piece) gets the absolute episode number from Cinemeta's episode list.
- IMDb movie: the entry of type MOVIE (megaplay plays it as episode 1).

## Routes

- `POST /query` — `{ imdb, type, season, episode }` or `{ id: "kitsu:…" }`; up to two streams, sub and dub.
- `GET /hls?u=&s=` — signed proxy for playlists (rewritten), segments and subtitles.
- `GET /catalogs` — no catalogs, the `kitsu:` stream prefix and one switchable source, `anikoto`.

## Env

| Variable | Default | |
|---|---|---|
| `ANIKOTO_PUBLIC_URL` | `http://localhost:5200` | Public base of `/hls` (VPS: `https://STREMIO_HOST/anikoto`) |
| `ANIKOTO_SECRET` | random per start | Signs `/hls` links |
| `ANIKOTO_DUB` | on | `0` leaves the dub out |
| `ANIKOTO_TIMEOUT_MS` | 6000 | Per upstream request |
| `MEGAPLAY_URL`, `MEGAPLAY_KEY`, `MEGAPLAY_IV` | megaplay.buzz, its key | |
| `ANIME_LIST_URL`, `CINEMETA_URL` | Fribb on GitHub, Cinemeta | |
