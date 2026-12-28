# anime-provider

Anime catalogs for the Stremio board that belong to no source. Port 5400, internal only.

| Catalog | Type | What |
|---|---|---|
| `anime-new` | series | Episodes aired in the last two weeks, newest first; a show once, at its latest episode ("Episode 12") |
| `anime-trending` | series | AniList trending |
| `anime-season` | series | This AniList season (Winter = Jan–Mar … Fall = Oct–Dec), by popularity |
| `anime-top` | series | Top rated |
| `anime-movies` | movie | Anime films by popularity |

All but `anime-new` take a `genre` (AniList genres); all take `skip`.

Lists come from AniList's GraphQL API (no key). Every title is turned into its IMDb id with
[Fribb's anime-lists](https://github.com/Fribb/anime-lists) (reloaded daily); titles without one
are left out, and seasons of one show (same IMDb id) are listed once. So Stremio opens Cinemeta's
card for the title and asks every source for streams by that IMDb id, and Core maps Cinemeta's
episode numbers as usual.

Lists are cached in memory (new episodes 15 min, trending 1 h, season 3 h, top and movies 12 h);
an older list is served when AniList fails. `/query` answers nothing: the provider has no streams
and no switchable sources.

Env: `PORT` (5400), `ANILIST_URL`, `ANIME_LIST_URL`.
