# cinejoy-provider

Films and series in English from [Cinejoy](https://cinejoy.pk) for StreamHub. Port 5300.

Cinejoy is a SvelteKit app that asks its API, `api2.wing.st`, for a stream per TMDB id from one of four servers. Every server is returned as its own stream:

| Server | CDN | Notes | Through this server |
|---|---|---|---|
| Light | lightspeed.st | up to 4K (HEVC at 2160p), 5.1, English subtitles | everything: the CDN answers 404 "Removed" without Cinejoy's Origin, segments included |
| Nebula | bright67.online | 1080p | everything: the host is cut by SNI on some home networks |
| Solara | vedge.cursed.st | up to 1080p | nothing |
| Polaris | erebus.cursed.st | 1080p, up to ~45 subtitle languages; links signed for about an hour | nothing |

## The API (`src/lumen.ts`)

The request and the answer are sealed ("lumen-gate-v2"):

1. `GET /crush.wasm` exports `alloc`, `dealloc`, `seal_request(msg, msgLen, seed, seedLen, out, outCap)` and imports nothing, so it runs in Node. The message is JSON `{"path": "/Light/movie", "payload": {"tmdb": "27205"}}` (`/Light/series` with `season` and `episode` as strings), the seed 44 random bytes. The output is `responseKey (32) | keyId (1) | ephemeral public key (65) | body`.
2. `POST /g`, `Content-Type: text/plain`, with the body.
3. The answer is `iv (12) | ciphertext + tag (16)`, AES-256-GCM with `responseKey`, AAD = `"lumen-gate-v2" | 0x00 | 0x02 | keyId | ephemeral key`. The plaintext is `{"status": 200, "data": {"stream": [{"type": "hls", "playlist", "captions": [...]}]}}`.

A 404 from `/g` means the key moved on: the WASM is fetched again and the call repeated once, as the site does. `GET /servers` lists the servers with their status (cached 10 min); servers that are not `ok` are skipped.

Each master playlist is read once before it is handed out: that drops dead links and gives the resolution and audio tracks for the title.

## Routes

- `POST /query` — `{ imdb, type, season, episode }`; IMDb → TMDB through TMDB `/find` (or Cinemeta's `moviedb_id`), all servers at once.
- `GET /hls?u=&s=` — signed proxy (HMAC with `CINEJOY_SECRET`) for the proxied servers: playlists (found by `#EXTM3U`, whatever their name and type) are rewritten, segments (named `.png`/`.jpg`) and subtitles passed through with Cinejoy's Origin.
- `GET /catalogs` — no catalogs, one switchable source, `cinejoy`.

## Env

| Variable | Default | |
|---|---|---|
| `CINEJOY_PUBLIC_URL` | `http://localhost:5300` | Public base of `/hls` (VPS: `https://STREMIO_HOST/cinejoy`) |
| `CINEJOY_SECRET` | random per start | Signs `/hls` links |
| `CINEJOY_SERVERS` | `Light,Nebula,Solara,Polaris` | Which servers, in this order |
| `CINEJOY_PROXY` | `Light,Nebula` | Servers that go through `/hls` |
| `CINEJOY_TIMEOUT_MS` | 5000 | Per upstream request |
| `CINEJOY_API_URL` | `https://api2.wing.st` | |
| `TMDB_API_KEY` | — | v3 key or v4 token; Cinemeta is the fallback |
