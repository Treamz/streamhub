/* Каталог AnimeON для Stremio/Nuvio: рядки на головній, пошук і картка тайтлу (meta).
   Джерело — відкритий API сайту animeon.club (той самий, що й у його фронтенду):
     GET /api/anime?pageSize=30&pageIndex=N&sortType=views|weighted-rating|created&sort=desc
         &status=ongoing|released,ongoing&type=tv,ona,ova,special|movie&genres=<slug>&search=<текст>
         → {results:[…], totalCount} (не більше 30 на сторінку);
     GET /api/anime-update/recently-updated?take=50&skip=N → нові серії (по рядку на озвучку й плеєр);
     GET /api/stats/anime/popular/<дата>?take=48&skip=N → «популярне зараз» за переглядами;
     GET /api/anime/<id> → {moved, redirectTo:<slug>}; GET /api/anime/<slug> → повна картка
         (назви, опис, жанри, рік, рейтинг, imdbId, malId, кількість серій, постер, скріншоти);
     GET /api/anime/<slug>/episodes-info → серії з назвами українською й датами виходу;
     GET /api/genre → жанри (nameUa, slug).
   Постери (/api/uploads/images/…) віддаються без Referer, тому йдуть прямими посиланнями.
   Окремі сезони на AnimeON — окремі тайтли, тож кожен тайтл — своя картка з сезоном 1.
   Id: animeon:<id> (картка й фільм), animeon:<id>:<серія> (серія). */
'use strict';

var PAGE = 30;
var CATALOG_TTL = 20 * 60 * 1000;
var SEARCH_TTL = 10 * 60 * 1000;
var META_TTL = 3 * 3600 * 1000;
var GENRES_TTL = 24 * 3600 * 1000;
var SERIES_TYPES = 'tv,ona,ova,special';
var BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

/* Каталоги в маніфесті. key — для вимкнення в конфігу (no-<key>). */
var DEFS = [
  { key: 'new', id: 'animeon-new', type: 'series', name: 'AnimeON · Нові серії', genre: false },
  { key: 'popular', id: 'animeon-popular', type: 'series', name: 'AnimeON · Популярне', genre: true },
  { key: 'ongoing', id: 'animeon-ongoing', type: 'series', name: 'AnimeON · Онгоїнги', genre: true },
  { key: 'top', id: 'animeon-top', type: 'series', name: 'AnimeON · Найкраще', genre: true },
  { key: 'movies', id: 'animeon-movies', type: 'movie', name: 'AnimeON · Фільми', genre: true },
  { key: 'search', id: 'animeon-search', type: 'series', name: 'AnimeON', search: true },
  { key: 'search', id: 'animeon-search-movie', type: 'movie', name: 'AnimeON · Фільми', search: true }
];

var KEYS = [];
DEFS.forEach(function (d) {
  if (KEYS.indexOf(d.key) < 0) KEYS.push(d.key);
});

var LABELS = {
  new: 'Нові серії — тайтли, до яких щойно додали серію',
  popular: 'Популярне — що найбільше дивляться зараз',
  ongoing: 'Онгоїнги — серіали, що виходять',
  top: 'Найкраще — за рейтингом AnimeON',
  movies: 'Фільми — повнометражки за популярністю',
  search: 'Пошук — рядок AnimeON у пошуку Stremio'
};

var STATUS_UA = { ongoing: 'Онгоїнг', released: 'Завершено', anons: 'Анонс' };
var TYPE_UA = { tv: 'ТБ-серіал', ona: 'ONA', ova: 'OVA', special: 'Спешл', movie: 'Фільм' };

function plain(md) {
  return String(md || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_`#>\u200b]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function createCatalog(opts) {
  var memo = opts.memo;
  var host = String(opts.host || 'https://animeon.club').replace(/\/+$/, '');
  var api = host + '/api';

  function get(path, timeout) {
    return opts.getJson(api + path, {
      headers: { 'User-Agent': BROWSER_UA, Referer: host + '/', Origin: host },
      timeout: timeout || 8000
    });
  }

  function image(img, big) {
    if (!img) return '';
    var file = typeof img === 'string' ? img : (big ? img.original || img.preview : img.preview || img.original);
    if (!file) return '';
    if (String(file).indexOf('http') === 0) return file;
    return api + '/uploads/images/' + String(file).replace(/^\//, '');
  }

  function stremioType(t) {
    return t === 'movie' ? 'movie' : 'series';
  }

  function year(a) {
    var m = String(a.releaseDate || a.dateStart || '').match(/(19|20)\d{2}/);
    return m ? m[0] : '';
  }

  /* ---------- Жанри: nameUa ↔ slug ---------- */

  var genreList = [];
  function loadGenres() {
    return memo('aoncat:genres', GENRES_TTL, function () {
      return get('/genre', 6000).then(function (list) {
        var out = (Array.isArray(list) ? list : []).filter(function (g) { return g && g.slug && g.nameUa; }).map(function (g) {
          return { name: g.nameUa, slug: g.slug };
        });
        out.sort(function (a, b) { return a.name.localeCompare(b.name, 'uk'); });
        if (!out.length) throw new Error('AnimeON: порожній список жанрів');
        genreList = out;
        return out;
      });
    }).then(null, function () {
      return genreList;
    });
  }

  function genreSlug(name) {
    var n = String(name || '').trim().toLowerCase();
    var hit = null;
    genreList.forEach(function (g) {
      if (!hit && (g.name.toLowerCase() === n || g.slug === n)) hit = g.slug;
    });
    return hit;
  }

  /* ---------- Маніфест ---------- */

  function manifestCatalogs(disabled) {
    disabled = disabled || [];
    var names = genreList.map(function (g) { return g.name; });
    return DEFS.filter(function (d) { return disabled.indexOf(d.key) < 0; }).map(function (d) {
      var extra = [];
      var supported = [];
      if (d.search) {
        extra.push({ name: 'search', isRequired: true });
        supported.push('search');
      }
      if (d.genre && names.length) {
        extra.push({ name: 'genre', options: names, isRequired: false });
        supported.push('genre');
      }
      extra.push({ name: 'skip', isRequired: false });
      supported.push('skip');
      var c = { type: d.type, id: d.id, name: d.name, extra: extra, extraSupported: supported };
      if (d.search) c.extraRequired = ['search'];
      return c;
    });
  }

  /* ---------- Прев'ю для рядків ---------- */

  function preview(a, note) {
    var y = year(a);
    var bits = [];
    if (note) bits.push(note);
    var rating = Number(a.rating) || 0;
    if (rating) bits.push('★ ' + rating.toFixed(1) + ' AnimeON');
    var text = plain(a.description);
    if (text) bits.push(text.length > 300 ? text.slice(0, 297) + '…' : text);
    var out = {
      id: 'animeon:' + a.id,
      type: stremioType(a.type),
      name: a.titleUa || a.titleEn || a.titleOriginal || 'Без назви',
      poster: image(a.image, false),
      posterShape: 'poster'
    };
    if (y) out.releaseInfo = y;
    if (bits.length) out.description = bits.join('\n');
    if (a.genres && a.genres.length) out.genres = a.genres.map(function (g) { return g.nameUa || g.nameEn; }).filter(Boolean);
    return out;
  }

  /* Сторінки /api/anime по 30; skip Stremio може бути не кратним 30 — тоді дві сторінки й зріз. */
  function animeList(params, skip, ttl) {
    function page(n) {
      var qs = Object.keys(params).filter(function (k) { return params[k] !== undefined && params[k] !== ''; }).map(function (k) {
        return k + '=' + encodeURIComponent(params[k]);
      });
      qs.push('pageSize=' + PAGE, 'pageIndex=' + n);
      var path = '/anime?' + qs.join('&');
      return memo('aoncat:' + path, ttl, function () {
        return get(path).then(function (j) {
          return { list: j && Array.isArray(j.results) ? j.results : [], total: j && j.totalCount || 0 };
        });
      });
    }
    var first = Math.floor(skip / PAGE) + 1;
    var offset = skip % PAGE;
    return page(first).then(function (p) {
      if (!offset || p.list.length < PAGE) return p.list.slice(offset);
      return page(first + 1).then(function (p2) {
        return p.list.concat(p2.list).slice(offset, offset + PAGE);
      }, function () {
        return p.list.slice(offset);
      });
    });
  }

  /* Джерела з повторами/зайвим (нові серії: рядок на кожну озвучку; популярне: є фільми й анонси):
     збираємо унікальні тайтли з послідовних сторінок, доки не набереться skip + 30. */
  function accumulate(name, fetchPage, accept, skip, maxPages) {
    var seen = {};
    var out = [];
    function step(n) {
      if (out.length >= skip + PAGE || n >= maxPages) return Promise.resolve(out.slice(skip, skip + PAGE));
      return memo('aoncat:' + name + ':' + n, CATALOG_TTL, function () {
        return fetchPage(n);
      }).then(function (rows) {
        rows.forEach(function (r) {
          var a = r.anime;
          if (!a || !a.id || seen[a.id] || !accept(a)) return;
          seen[a.id] = 1;
          out.push(r);
        });
        if (!rows.length) return out.slice(skip, skip + PAGE);
        return step(n + 1);
      });
    }
    return step(0);
  }

  function newEpisodes(skip) {
    return accumulate('new', function (n) {
      return get('/anime-update/recently-updated?take=50&skip=' + n * 50).then(function (rows) {
        return Array.isArray(rows) ? rows : [];
      });
    }, function (a) {
      return a.type !== 'movie';
    }, skip, 12).then(function (rows) {
      return rows.map(function (r) {
        var note = String(r.update || '').replace(/\s*\([A-Z]+\)\s*$/, '');
        return preview(r.anime, note);
      });
    });
  }

  function popularNow(skip) {
    var day = new Date().toISOString().slice(0, 10);
    return accumulate('popular:' + day, function (n) {
      return get('/stats/anime/popular/' + day + '?take=48&skip=' + n * 48).then(function (j) {
        return (j && Array.isArray(j.results) ? j.results : []);
      });
    }, function (a) {
      return a.type !== 'movie' && a.status !== 'anons';
    }, skip, 10).then(function (rows) {
      return rows.map(function (r) { return preview(r.anime); });
    });
  }

  function catalog(type, id, extra) {
    var def = null;
    DEFS.forEach(function (d) {
      if (!def && d.id === id && d.type === type) def = d;
    });
    if (!def) return Promise.resolve({ metas: [] });
    var skip = Math.max(0, Number(extra.skip) || 0);
    var job;
    var slug = null;
    if (def.genre && extra.genre) {
      slug = genreSlug(extra.genre);
      if (!slug) return Promise.resolve({ metas: [] });
    }
    if (def.search) {
      var q = String(extra.search || '').trim();
      if (q.length < 2) return Promise.resolve({ metas: [] });
      job = animeList({ search: q, type: def.type === 'movie' ? 'movie' : SERIES_TYPES }, skip, SEARCH_TTL).then(function (list) {
        return list.map(function (a) { return preview(a); });
      });
    } else if (def.key === 'new') {
      job = newEpisodes(skip);
    } else if (def.key === 'popular' && !slug) {
      job = popularNow(skip);
    } else {
      var params = { sort: 'desc', status: 'released,ongoing', type: SERIES_TYPES, genres: slug || '' };
      if (def.key === 'popular') params.sortType = 'views';
      if (def.key === 'ongoing') {
        params.status = 'ongoing';
        params.sortType = 'views';
      }
      if (def.key === 'top') {
        params.sortType = 'weighted-rating';
        params.sort = 'DESC';
      }
      if (def.key === 'movies') {
        params.type = 'movie';
        params.sortType = 'views';
      }
      job = animeList(params, skip, CATALOG_TTL).then(function (list) {
        return list.map(function (a) { return preview(a); });
      });
    }
    return job.then(function (metas) {
      return { metas: metas, cacheMaxAge: def.search ? 600 : 1200 };
    });
  }

  /* ---------- Картка тайтлу ---------- */

  function details(id) {
    return memo('aoncat:details:' + id, META_TTL, function () {
      return get('/anime/' + encodeURIComponent(id)).then(function (j) {
        if (j && j.moved && j.redirectTo) return get('/anime/' + encodeURIComponent(j.redirectTo));
        return j;
      }).then(function (a) {
        if (!a || !a.id) throw new Error('AnimeON: тайтл ' + id + ' не знайдено');
        return a;
      });
    });
  }

  /* Серії з назвами (без перекладів — у One Piece відповідь важить майже 1 МБ). */
  function episodesInfo(slug) {
    return memo('aoncat:epinfo:' + slug, META_TTL, function () {
      return get('/anime/' + encodeURIComponent(slug) + '/episodes-info', 10000).then(function (list) {
        return (Array.isArray(list) ? list : []).map(function (e) {
          return { n: Number(e.episode) || 0, ua: e.titleUa || '', en: e.title || '', aired: e.aired || '', filler: !!e.filler, recap: !!e.recap };
        }).filter(function (e) { return e.n > 0; });
      });
    }).then(null, function () {
      return [];
    });
  }

  function meta(id) {
    return details(id).then(function (a) {
      return episodesInfo(a.slug).then(function (eps) {
        var type = stremioType(a.type);
        var y = year(a);
        var poster = image(a.image, true);
        var shots = (a.screenshots || []).map(function (s) { return image(s, true); }).filter(Boolean);
        var head = [];
        var orig = a.titleOriginal || a.titleEn;
        if (orig && orig !== a.titleUa) head.push(orig + (a.titleEn && a.titleOriginal && a.titleEn !== a.titleOriginal ? ' / ' + a.titleEn : ''));
        var facts = [];
        if (TYPE_UA[a.type]) facts.push(TYPE_UA[a.type]);
        if (STATUS_UA[a.status]) facts.push(STATUS_UA[a.status]);
        var count = Math.max(Number(a.availableEpisodes) || 0, Number(a.episodesAired) || 0);
        if (type === 'series' && count) facts.push('серій: ' + count + (Number(a.episodes) > count ? ' з ' + a.episodes : ''));
        if (Number(a.rating)) facts.push('★ ' + Number(a.rating).toFixed(1) + ' AnimeON');
        if (Number(a.malScored)) facts.push('MAL ' + a.malScored);
        if (a.age) facts.push(a.age);
        if (a.studio && a.studio.name) facts.push(a.studio.name);
        if (facts.length) head.push(facts.join(' · '));
        var text = plain(a.description);
        var out = {
          id: 'animeon:' + a.id,
          type: type,
          name: a.titleUa || a.titleEn || a.titleOriginal || 'Без назви',
          poster: poster,
          posterShape: 'poster',
          background: image(a.backgroundImage, true) || shots[0] || poster,
          description: head.concat(text ? [text] : []).join('\n\n'),
          genres: (a.genres || []).map(function (g) { return g.nameUa || g.nameEn; }).filter(Boolean),
          website: host + '/anime/' + a.slug,
          links: []
        };
        if (y) out.releaseInfo = y + (a.status === 'ongoing' && type === 'series' ? '–' : '');
        if (a.dateStart && !/^1970/.test(a.dateStart)) out.released = a.dateStart;
        if (a.episodeTime) out.runtime = a.episodeTime;
        if (a.imdbId && /^tt\d+$/.test(a.imdbId)) {
          out.imdb_id = a.imdbId;
          out.links.push({ name: 'IMDb', category: 'imdb', url: 'https://www.imdb.com/title/' + a.imdbId + '/' });
        }
        if (type === 'movie') {
          out.behaviorHints = { defaultVideoId: 'animeon:' + a.id };
          return out;
        }
        /* Серії 1..N: N — скільки вийшло з озвучкою (availableEpisodes); назви й дати — з episodes-info. */
        var byNum = {};
        var last = count;
        eps.forEach(function (e) {
          byNum[e.n] = e;
        });
        if (!last && eps.length) last = eps[eps.length - 1].n;
        var videos = [];
        var n;
        for (n = 1; n <= last && n <= 3000; n++) {
          var e = byNum[n] || {};
          var tag = e.filler ? ' (філер)' : (e.recap ? ' (рекап)' : '');
          var v = {
            id: 'animeon:' + a.id + ':' + n,
            title: (e.ua || e.en || 'Серія ' + n) + tag,
            season: 1,
            episode: n,
            number: n
          };
          if (e.aired) v.released = e.aired;
          if (e.ua && e.en && e.en !== e.ua) v.overview = e.en;
          videos.push(v);
        }
        out.videos = videos;
        return out;
      });
    }).then(function (m) {
      return { meta: m, cacheMaxAge: 3600 };
    });
  }

  loadGenres();

  return {
    keys: KEYS,
    labels: LABELS,
    loadGenres: loadGenres,
    manifestCatalogs: manifestCatalogs,
    catalog: catalog,
    meta: meta,
    details: details
  };
}

module.exports = { createCatalog: createCatalog, KEYS: KEYS, LABELS: LABELS };
