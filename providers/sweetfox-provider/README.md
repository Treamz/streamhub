# sweetfox-provider

Streams from [SweetFox](https://sweetfox.st) for StreamHub. Port 5100.

SweetFox has no videos of its own. It embeds third-party players by TMDB id: vidlink, vidora, vsembed, cinezo and others. Four of them are used here:

- **Jennifer** — cinezo's "Jennifer 4K" server (`punkflix.net`). It answers a plain JSON per TMDB id with one HLS stream, up to 4K, with every audio track and subtitles.
- **Vidora** — `stream.hls.lol/mbox?tmdbId=&type=` (`src/vidora.ts`): plain JSON with MP4 files on the hakunaymatata CDN. Tracks: original; English sub and dub for anime; Hindi, Tamil and Telugu dubs. The player solves a proof-of-work first, but `/mbox` only checks for a browser User-Agent. The MP4s open from any IP without headers, so nothing is proxied. One stream per language and mode, at the best quality.
- **VidRift** — `embed.vidrift.net/embed/…` (`src/vidrift.ts`). The page, fetched with browser navigation headers, carries `embedMeta.bigbangUrl`, a ready HLS master with its audio tracks and subtitles. The master and its fMP4 segments (named `.jpg`) open from any IP without headers, so nothing is proxied. Cloudflare in front of the page refuses Node's TLS fingerprint, so the page is fetched with `curl` (the image installs it).
- **VidSrc** — the vsembed player (`src/vidsrc.ts`). The chain:
  1. `vsembed.ru/vs_src.php` returns the inner player page.
  2. Its player page carries an `apiToken`, single-use and bound to this server's /24.
  3. `api.php?…&stream_urls` returns the stream list, encrypted with ChaCha20. The answer also links a WASM decryptor that changes every 5 minutes; it imports nothing and runs in Node.
  4. `generate.php` returns a segment token (4 h, bound to this /24).

  About 1 s in all, with no browser. Segments are JPEG files with the video appended, and the token only works from this server. So `/vs` proxies playlists and segments: it stamps the token, rewrites the playlists and cuts the picture off. **The video goes through this server.** `/vs` only opens URLs it signed itself (HMAC with `SWEETFOX_SECRET`), because the stream hosts change all the time.

Not used:
- vidlink answers non-browser clients with decoy links to hosts that do not exist.
- VidQueen, VidGold and VidMario (SweetFox's own player under three names) sit behind a Cloudflare Turnstile captcha.
- VidBolt answers 404 for every title, a browser with SweetFox's Referer included.
- vidcine is cinezo with VidRift's look.
- vidup runs its player in a bytecode VM, with signed and encrypted API calls; only a real browser gets a stream.
- cinezo's other servers: Zendaya answers 410, Sadie is behind a Cloudflare block, Berlin adds advertising subtitles.

- `POST /query` takes `{ imdb, type, season, episode }`. It maps IMDb to TMDB (TMDB `/find`, or Cinemeta's `moviedb_id`), asks all servers at once and returns their streams.
- `GET /hls?u=` serves punkflix playlists. They only open with a browser User-Agent and cinezo's Referer. The segment links in them point straight at the CDN, which needs no headers, so video does not pass through this server.
- `GET /sub?u=` does the same for subtitles.
- `GET /vs?u=&s=` proxies VidSrc playlists and segments (see above).
- `GET /catalogs` declares one switchable source, `sweetfox`.
- Only `*.punkflix.net` URLs are proxied.

| Env | Default | |
|---|---|---|
| `SWEETFOX_PUBLIC_URL` | `http://localhost:5100` | Where clients reach `/hls` and `/sub` (on the VPS: `https://STREMIO_HOST/sweetfox`) |
| `TMDB_API_KEY` | unset | IMDb → TMDB; without it Cinemeta is used |
| `PUNKFLIX_URL` | `https://punkflix.net` | |
| `SWEETFOX_TIMEOUT_MS` | `6000` | Per punkflix request |
| `SWEETFOX_VIDSRC` | on | `0` turns VidSrc off |
| `SWEETFOX_VIDORA` | on | `0` turns Vidora off |
| `SWEETFOX_VIDRIFT` | on | `0` turns VidRift off |
| `SWEETFOX_SECRET` | random at start | Signs `/vs` links; set it so links survive a restart |
| `VSEMBED_URL`, `VSEMBED_TIMEOUT_MS` | `https://vsembed.ru`, `6500` | |

Links expire after about 4 hours (`expires_in_sec` in the punkflix answer), so they are fetched again on every request.
