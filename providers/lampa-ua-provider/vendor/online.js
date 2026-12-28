/* Українські джерела для Lampa.
   Один файл, ES5, без збірки. AnimeON (власний API) і вісім сайтів на DLE
   (UAKino, UASerials, UAFlix, Eneyida, UAFilm, Kinotron, AniTube, AnimeUA)
   через спільний DLE-рушій: пошук → сторінка → плейлист/плеєри → серії.
   Потік: Ashdi / Moon / Fenix / PlayerJS → прямий m3u8/mp4, інакше iframe як запасний варіант.
   Налаштування «Сервер: Авто»: усе це робить сервер (stremio/server.js, JSON API /api/v1),
   плагін робить 1–2 запити; якщо сервер не відповідає — той самий рушій працює тут, через проксі. */
(function (root) {
  'use strict';

  var VERSION = '1.4.1';
  var UA = 'Mozilla/5.0';
  var TIMEOUT = 20000;
  var CACHE_TTL = 20 * 60 * 1000;
  var CACHE_MAX = 40;
  var SETTINGS_ID = 'ua_sources';
  var ANIMEON = 'https://animeon.club';
  var MOON = 'https://moonanime.net';
  var FENIX = 'https://fenixplay.xyz';
  var ASHDI = 'https://ashdi.vip';
  /* Запасні сталі Moon з розбору сторінки. Жива сторінка крутить зсув і ключ,
     тому спершу читаємо їх зі скрипта, а ці лишаємо запасним варіантом. */
  var MOON_FALLBACK = {
    start: 10939,
    end: 10971,
    key: 'fx2tEm9pZTJAzS8Y0kcbjztq77XON1tA/rK/FcL1BA4='
  };
  /* Порядок плеєрів залежить від платформи (обирає install через setPlayerOrder):
     у браузері й на iOS Moon перший — 1080p, без реклами, CDN сам дає CORS для сторінки;
     на Android Ashdi перший — CDN Moon за перевіркою Cloudflare, нативний плеєр отримає 403.
     Без Lampa (Node, тести рушія) — порядок Android. */
  var PLAYER_ORDER_ANDROID = ['Ashdi', 'Moon', 'Fenix'];
  var PLAYER_ORDER_WEB = ['Moon', 'Ashdi', 'Fenix'];
  /* Спільний конфіг джерел. engine: 'animeon' — власний API, 'dle' — спільний DLE-рушій.
     Відмінності сайтів задаються полями, а не окремими парсерами:
       mirrors   — запасні адреси, якщо основна не відповідає (мережева помилка);
       hostRe    — які домени вважати «своїми» (сайт переїжджає між доменами);
       linkRe    — шлях картки, якщо він не у форматі DLE «/123-nazva.html»;
       searchPath— GET-пошук замість стандартного POST /index.php?do=search;
       anime     — аніме-джерело (для підказки в списку);
       login     — серії бувають лише для залогінених: можна вказати cookie в налаштуваннях;
       geo       — сайт показує плеєр лише з українського IP. */
  var SOURCES = [
    { id: 'animeon', name: 'AnimeON', host: ANIMEON, engine: 'animeon', anime: true, descr: 'Аніме українською: пошук, озвучки, серії' },
    { id: 'uakino', name: 'UAKino', host: 'https://uakino.best', engine: 'dle', hostRe: /(^|\.)uakino\.[a-z]+$/i, geo: true, descr: 'Фільми, серіали, мультфільми' },
    { id: 'uaserials', name: 'UASerials', host: 'https://uaserials.pro', engine: 'dle', mirrors: ['https://uaserials.my'], hostRe: /(^|\.)uaserials\.[a-z]+$/i, geo: true, descr: 'Серіали й фільми' },
    { id: 'uaflix', name: 'UAFlix', host: 'https://uafix.net', engine: 'dle', hostRe: /(^|\.)uafi?x\.[a-z]+$/i, linkRe: /^\/(?!page\/|tags\/|xfsearch\/|user\/|index|top-)[a-z-]+\/[a-z0-9-]+\/$/i, login: true, geo: true, descr: 'Фільми, серіали, аніме' },
    { id: 'eneyida', name: 'Eneyida', host: 'https://eneyida.tv', engine: 'dle', hostRe: /(^|\.)eneyida\.[a-z]+$/i, geo: true, descr: 'Фільми й серіали' },
    { id: 'uafilm', name: 'UAFilm', host: 'https://klonua.com', engine: 'dle', hostRe: /(^|\.)klonua\.[a-z]+$/i, descr: 'Фільми й серіали (klonua)' },
    { id: 'kinotron', name: 'Kinotron', host: 'https://kinotron.tv', engine: 'dle', hostRe: /(^|\.)kinotron\.[a-z]+$/i, descr: 'Фільми й серіали' },
    { id: 'anitube', name: 'AniTube', host: 'https://anitube.in.ua', engine: 'dle', hostRe: /(^|\.)anitube\.[a-z.]+$/i, anime: true, descr: 'Аніме: озвучки, плеєри Ashdi/Moon' },
    { id: 'animeua', name: 'AnimeUA', host: 'https://animeua.club', engine: 'dle', hostRe: /(^|\.)animeua\.[a-z]+$/i, anime: true, descr: 'Аніме' }
  ];
  var BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
  var TYPE_LABEL = { film: 'фільм', serial: 'серіал' };
  var LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  var FIXED = null;
  var inflateMode = 'auto';

  function debug() {
    try {
      if (root && root.UA_DEBUG && typeof console !== 'undefined' && console.log) {
        var args = ['[ua_sources]'];
        var i;
        for (i = 0; i < arguments.length; i++) args.push(arguments[i]);
        console.log.apply(console, args);
      }
    } catch (e) {}
  }

  function error(message, status) {
    var err = new Error(message);
    err.status = status || 0;
    return err;
  }

  function isNode() {
    try {
      return typeof module === 'object' && !!module.exports && typeof process !== 'undefined' && !!(process.versions && process.versions.node);
    } catch (e) {
      return false;
    }
  }

  function nodeRequire(name) {
    if (!isNode() || typeof require !== 'function') return null;
    try {
      return require(name);
    } catch (e) {
      return null;
    }
  }

  function originOf(url) {
    var m = String(url || '').match(/^(https?:\/\/[^\/]+)/i);
    return m ? m[1] : '';
  }

  function hostOf(url) {
    var m = String(url || '').match(/^https?:\/\/([^\/:]+)/i);
    return m ? m[1].toLowerCase() : '';
  }

  function trimSlash(s) {
    return String(s || '').replace(/\/+$/, '');
  }

  function norm(s) {
    return String(s || '').toLowerCase().replace(/['’`]/g, '').replace(/[^0-9a-zа-яіїєґё]+/gi, ' ').replace(/\s+/g, ' ').trim();
  }

  function plainText(s) {
    return String(s || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/[#>*_`]/g, '').replace(/\s+/g, ' ').trim();
  }

  function padB64(s) {
    s = String(s || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return s;
  }

  function b64decode(s) {
    s = padB64(s);
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    var i;
    for (i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 255;
    return out;
  }

  function bytesToString(bytes) {
    if (typeof TextDecoder === 'function') {
      try {
        return new TextDecoder('utf-8').decode(bytes);
      } catch (e) {}
    }
    var s = '';
    var i;
    for (i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    try {
      return decodeURIComponent(escape(s));
    } catch (e2) {
      return s;
    }
  }

  function concatBytes(a, b) {
    var out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  }

  function createCache(max, ttl) {
    var map = {};
    var order = [];
    return {
      get: function (key) {
        var hit = map[key];
        if (!hit) return undefined;
        if (ttl && Date.now() - hit.t > ttl) {
          delete map[key];
          return undefined;
        }
        return hit.v;
      },
      set: function (key, value) {
        if (!map.hasOwnProperty(key)) order.push(key);
        map[key] = { t: Date.now(), v: value };
        while (order.length > max) {
          var old = order.shift();
          delete map[old];
        }
      },
      del: function (key) {
        delete map[key];
      }
    };
  }

  /* Найпростіший cookie-jar: домен → {ім'я: значення}. Тримає PHPSESSID і
     dle_user_id/dle_password між запитами (пошук DLE, playlists.php, вхід). */
  function createCookieJar(initial) {
    var store = {};
    function domainOf(url) {
      return hostOf(url).replace(/^www\./, '');
    }
    function put(domain, pair) {
      var eq = pair.indexOf('=');
      if (eq <= 0) return;
      var name = pair.slice(0, eq).trim();
      var value = pair.slice(eq + 1).trim();
      if (!store[domain]) store[domain] = {};
      if (value === '' || value === 'deleted') delete store[domain][name];
      else store[domain][name] = value;
    }
    var jar = {
      store: function (url, list) {
        var d = domainOf(url);
        var i;
        for (i = 0; i < (list || []).length; i++) put(d, String(list[i]).split(';')[0]);
      },
      set: function (url, cookieString) {
        var d = domainOf(url);
        var parts = String(cookieString || '').split(';');
        var i;
        for (i = 0; i < parts.length; i++) put(d, parts[i]);
      },
      header: function (url) {
        var h = domainOf(url);
        var out = [];
        var d;
        for (d in store) {
          if (!store.hasOwnProperty(d)) continue;
          if (h !== d && h.slice(-(d.length + 1)) !== '.' + d) continue;
          var n;
          for (n in store[d]) if (store[d].hasOwnProperty(n)) out.push(n + '=' + store[d][n]);
        }
        return out.join('; ');
      }
    };
    if (initial) {
      var u;
      for (u in initial) if (initial.hasOwnProperty(u)) jar.set(u, initial[u]);
    }
    return jar;
  }

  function posterUrl(host, image) {
    if (!image) return '';
    if (typeof image === 'string') {
      if (image.indexOf('http') === 0) return image;
      return trimSlash(host) + '/api/uploads/images/' + image.replace(/^\//, '');
    }
    var file = image.preview || image.original || '';
    if (!file) return '';
    if (String(file).indexOf('http') === 0) return file;
    return trimSlash(host) + '/api/uploads/images/' + String(file).replace(/^\//, '');
  }

  function fetchText(url, options) {
    options = options || {};
    var origin = options.origin || originOf(url) || ANIMEON;
    var headers = {
      'User-Agent': UA,
      'Referer': options.referer || (origin + '/'),
      'Origin': origin,
      'Accept': options.accept || 'application/json, text/plain, */*',
      'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8'
    };
    if (options.headers) {
      var hk;
      for (hk in options.headers) {
        if (options.headers.hasOwnProperty(hk)) headers[hk] = options.headers[hk];
      }
    }
    /* Cookie: у Node і в нативному запиті Android заголовок Cookie працює;
       у браузері він заборонений, там працює credentials: 'include'. */
    var cookie = [options.cookie || '', options.jar ? options.jar.header(url) : ''].filter(Boolean).join('; ');
    if (cookie) headers.Cookie = cookie;
    var timeout = options.timeout || TIMEOUT;
    return new Promise(function (resolve, reject) {
      var done = false;
      function finish(err, value) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(value);
      }
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (ctrl) {
          try { ctrl.abort(); } catch (e) {}
        }
        finish(error('Час очікування вичерпано', 408));
      }, timeout);
      if (typeof fetch !== 'function') {
        finish(error('Немає з\'єднання: fetch недоступний', 0));
        return;
      }
      var init = {
        method: options.method || 'GET',
        headers: headers
      };
      if (options.body) init.body = options.body;
      if (options.withCredentials) init.credentials = 'include';
      if (ctrl) init.signal = ctrl.signal;
      fetch(url, init).then(function (res) {
        if (options.jar) {
          try {
            var list = res.headers.getSetCookie ? res.headers.getSetCookie() : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
            options.jar.store(res.url || url, list);
          } catch (eJar) {}
        }
        return res.text().then(function (text) {
          if (!res.ok) {
            var err = error('Сервер відповів помилкою (HTTP ' + res.status + ')', res.status);
            err.body = text;
            finish(err);
            return;
          }
          finish(null, text);
        }, function () {
          finish(error('Не вдалося прочитати відповідь', 502));
        });
      }, function (e) {
        if (e && e.name === 'AbortError') return;
        finish(error('Немає з\'єднання', 0));
      });
    });
  }

  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch (e) {
      throw error('Неочікувана відповідь сервера', 502);
    }
  }

  function createClient(opts) {
    opts = opts || {};
    var host = trimSlash(opts.host || ANIMEON);
    var fetchImpl = opts.fetchText || fetchText;
    var cache = createCache(CACHE_MAX, CACHE_TTL);
    var redirects = 0;

    function getJson(path) {
      var key = 'GET ' + host + path;
      var hit = cache.get(key);
      if (hit) return hit;
      var promise = fetchImpl(host + path, {
        referer: host + '/',
        origin: host,
        accept: 'application/json',
        timeout: opts.timeout || TIMEOUT
      }).then(function (text) {
        var data = parseJson(text);
        if (data && data.moved && data.redirectTo) {
          if (redirects > 2) throw error('Забагато переадресацій', 502);
          redirects++;
          var next = '/api/anime/' + encodeURIComponent(data.redirectTo);
          cache.del(key);
          return getJson(next);
        }
        return data;
      });
      cache.set(key, promise);
      promise.then(function () {}, function () {
        if (cache.get(key) === promise) cache.del(key);
      });
      return promise;
    }

    function mapItem(item) {
      return {
        id: item.id,
        title: item.titleUa || item.titleEn || item.titleOriginal || '',
        titleUa: item.titleUa || '',
        titleEn: item.titleEn || '',
        original: item.titleOriginal || item.titleEn || '',
        synonyms: item.synonyms || [],
        slug: item.slug || '',
        year: String(item.releaseDate || '').slice(0, 4),
        type: item.type || '',
        status: item.status || '',
        episodes: item.episodesAired || item.episodes || 0,
        poster: posterUrl(host, item.image) || (String(item.backgroundImage || '').indexOf('http') === 0 ? item.backgroundImage : ''),
        description: plainText(item.description).slice(0, 500)
      };
    }

    function search(text) {
      var q = String(text || '').trim();
      if (q.length < 2) return Promise.resolve([]);
      return getJson('/api/anime/search?text=' + encodeURIComponent(q)).then(function (data) {
        var list = data && data.result ? data.result : (data && data.length ? data : []);
        var out = [];
        var i;
        for (i = 0; i < list.length; i++) out.push(mapItem(list[i]));
        return out;
      });
    }

    function translations(animeId) {
      return getJson('/api/player/' + encodeURIComponent(animeId) + '/translations').then(function (data) {
        var list = data && data.translations ? data.translations : [];
        var out = [];
        var i;
        for (i = 0; i < list.length; i++) {
          var row = list[i] || {};
          var tr = row.translation || {};
          var players = [];
          var j;
          var rawPlayers = row.player || [];
          for (j = 0; j < rawPlayers.length; j++) {
            var p = rawPlayers[j] || {};
            if (!p.id) continue;
            players.push({
              id: p.id,
              name: p.name || 'Плеєр',
              episodesCount: p.episodesCount || 0,
              hasAds: !!p.hasAds
            });
          }
          if (!tr.id || !players.length) continue;
          out.push({
            id: tr.id,
            name: tr.name || 'Озвучка',
            isSub: !!tr.isSub,
            players: players
          });
        }
        return out;
      });
    }

    /* fromStart: у фільмів Ashdi/Moon єдина «серія» має номер 0, і без fromStart=true список порожній. */
    function episodes(animeId, playerId, translationId, skip, take, fromStart) {
      var path = '/api/player/' + encodeURIComponent(animeId) + '/episodes?take=' + (take || 100) + '&skip=' + (skip || 0) + '&playerId=' + encodeURIComponent(playerId) + '&translationId=' + encodeURIComponent(translationId) + '&includeAlternative=true' + (fromStart ? '&fromStart=true' : '');
      return getJson(path).then(function (data) {
        var list = data && data.episodes ? data.episodes : [];
        var out = [];
        var i;
        for (i = 0; i < list.length; i++) {
          var ep = list[i] || {};
          out.push({
            id: ep.id,
            episode: ep.episode,
            poster: ep.poster || ''
          });
        }
        var pag = data && data.pagination ? data.pagination : {};
        return {
          episodes: out,
          total: pag.total || out.length,
          first: pag.firstEpisode || (out[0] && out[0].episode) || 1,
          last: pag.lastEpisode || (out.length ? out[out.length - 1].episode : 0)
        };
      });
    }

    function episodeLink(episodeId) {
      return getJson('/api/player/' + encodeURIComponent(episodeId) + '/episode').then(function (data) {
        if (!data || !data.videoUrl) throw error('Посилання на відео не знайдено', 404);
        return {
          videoUrl: data.videoUrl,
          selection: data.selection || null
        };
      });
    }

    function details(slug) {
      return getJson('/api/anime/' + encodeURIComponent(slug)).then(mapItem);
    }

    return {
      host: host,
      search: search,
      translations: translations,
      episodes: episodes,
      episodeLink: episodeLink,
      details: details
    };
  }

  function scoreTitle(item, queries) {
    var names = [item.title, item.titleUa, item.titleEn, item.original].concat(item.synonyms || []);
    var best = 0;
    var qi;
    var ni;
    for (qi = 0; qi < queries.length; qi++) {
      var nq = norm(queries[qi]);
      if (nq.length < 2) continue;
      for (ni = 0; ni < names.length; ni++) {
        var nn = norm(names[ni]);
        if (!nn) continue;
        if (nn === nq) best = Math.max(best, 100);
        else if (nn.indexOf(nq) === 0 || nq.indexOf(nn) === 0) best = Math.max(best, 80);
        else if (nn.indexOf(nq) >= 0) best = Math.max(best, 60);
        else {
          var tokens = nq.split(' ');
          var hit = 0;
          var need = 0;
          var t;
          for (t = 0; t < tokens.length; t++) {
            if (tokens[t].length < 2) continue;
            need++;
            if (nn.indexOf(tokens[t]) >= 0) hit++;
          }
          if (need && hit) best = Math.max(best, Math.round(45 * hit / need));
        }
      }
    }
    return best;
  }

  function rankResults(items, queries, year) {
    var out = [];
    var i;
    for (i = 0; i < items.length; i++) {
      var item = items[i];
      var copy = {};
      var k;
      for (k in item) if (item.hasOwnProperty(k)) copy[k] = item[k];
      copy.score = scoreTitle(item, queries);
      if (year && String(item.year) === String(year)) copy.score += 8;
      if (item.status === 'anons') copy.score -= 20;
      out.push(copy);
    }
    out.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      var aa = a.status === 'anons' ? 1 : 0;
      var bb = b.status === 'anons' ? 1 : 0;
      if (aa !== bb) return aa - bb;
      if (year) {
        var da = a.year ? Math.abs(Number(a.year) - Number(year)) : 99;
        var db = b.year ? Math.abs(Number(b.year) - Number(year)) : 99;
        if (da !== db) return da - db;
      }
      return (b.episodes || 0) - (a.episodes || 0);
    });
    var relevant = [];
    for (i = 0; i < out.length; i++) if (out[i].score >= 40) relevant.push(out[i]);
    var list = relevant.length ? relevant : out;
    return list.slice(0, 24);
  }

  function searchAll(client, queries, year) {
    var uniq = [];
    var i;
    for (i = 0; i < queries.length; i++) {
      var q = String(queries[i] || '').trim();
      if (q.length >= 2 && uniq.indexOf(q) < 0) uniq.push(q);
    }
    if (!uniq.length) return Promise.resolve([]);
    var lastError = null;
    return Promise.all(uniq.map(function (q) {
      return client.search(q).then(function (list) {
        return list;
      }, function (err) {
        lastError = err;
        return [];
      });
    })).then(function (lists) {
      var byId = {};
      var li;
      for (li = 0; li < lists.length; li++) {
        var row;
        for (row = 0; row < lists[li].length; row++) {
          var item = lists[li][row];
          if (!byId[item.id]) byId[item.id] = item;
        }
      }
      var merged = [];
      var id;
      for (id in byId) if (byId.hasOwnProperty(id)) merged.push(byId[id]);
      if (!merged.length) {
        if (lastError) return Promise.reject(lastError);
        return [];
      }
      return rankResults(merged, uniq, year);
    });
  }

  function playerKind(url) {
    var h = String(url || '').toLowerCase();
    if (/\.m3u8(\?|$)/.test(h) || /\.mp4(\?|$)/.test(h)) return 'direct';
    if (h.indexOf('ashdi') >= 0) return 'ashdi';
    if (h.indexOf('fenix') >= 0) return 'fenix';
    if (h.indexOf('moon') >= 0) return 'moon';
    return 'iframe';
  }

  var playerOrder = function () {
    return PLAYER_ORDER_ANDROID;
  };
  function setPlayerOrder(fn) {
    playerOrder = fn;
  }
  function playerRank(name) {
    var i = playerOrder().indexOf(name);
    return i < 0 ? 9 : i + 1;
  }

  function BitReader(bytes, bitStart) {
    this.b = bytes;
    this.p = bitStart || 0;
  }
  BitReader.prototype.bit = function () {
    var bi = this.p >> 3;
    if (bi >= this.b.length) throw error('Не вдалося розпакувати сторінку Moon', 502);
    var v = (this.b[bi] >> (this.p & 7)) & 1;
    this.p++;
    return v;
  };
  BitReader.prototype.bits = function (n) {
    var v = 0;
    var i;
    for (i = 0; i < n; i++) v |= this.bit() << i;
    return v;
  };
  BitReader.prototype.align = function () {
    var extra = this.p & 7;
    if (extra) this.p += 8 - extra;
  };

  function makeHuff(lengths) {
    var max = 0;
    var i;
    for (i = 0; i < lengths.length; i++) if (lengths[i] > max) max = lengths[i];
    var count = [];
    for (i = 0; i <= max; i++) count[i] = 0;
    for (i = 0; i < lengths.length; i++) if (lengths[i]) count[lengths[i]]++;
    var offs = [];
    offs[1] = 0;
    for (i = 1; i < max; i++) offs[i + 1] = offs[i] + count[i];
    var symbol = [];
    for (i = 0; i < lengths.length; i++) {
      var len = lengths[i];
      if (!len) continue;
      symbol[offs[len]++] = i;
    }
    return {
      count: count,
      symbol: symbol,
      max: max,
      decode: function (reader) {
        var code = 0;
        var first = 0;
        var index = 0;
        var n;
        for (n = 1; n <= max; n++) {
          code |= reader.bit();
          var cnt = count[n];
          if (code - cnt < first) return symbol[index + (code - first)];
          index += cnt;
          first = (first + cnt) << 1;
          code <<= 1;
        }
        throw error('Не вдалося розпакувати сторінку Moon', 502);
      }
    };
  }

  function fixedTables() {
    if (FIXED) return FIXED;
    var lit = [];
    var dist = [];
    var i;
    for (i = 0; i < 144; i++) lit[i] = 8;
    for (i = 144; i < 256; i++) lit[i] = 9;
    for (i = 256; i < 280; i++) lit[i] = 7;
    for (i = 280; i < 288; i++) lit[i] = 8;
    for (i = 0; i < 32; i++) dist[i] = 5;
    FIXED = { lit: makeHuff(lit), dist: makeHuff(dist) };
    return FIXED;
  }

  function dynamicTables(reader) {
    var nlit = reader.bits(5) + 257;
    var ndist = reader.bits(5) + 1;
    var nlen = reader.bits(4) + 4;
    var clen = [];
    var i;
    for (i = 0; i < 19; i++) clen[i] = 0;
    for (i = 0; i < nlen; i++) clen[CLEN_ORDER[i]] = reader.bits(3);
    var clenH = makeHuff(clen);
    var lengths = [];
    var total = nlit + ndist;
    while (lengths.length < total) {
      var sym = clenH.decode(reader);
      if (sym < 16) lengths.push(sym);
      else if (sym === 16) {
        var prev = lengths.length ? lengths[lengths.length - 1] : 0;
        var rep = reader.bits(2) + 3;
        for (i = 0; i < rep; i++) lengths.push(prev);
      } else if (sym === 17) {
        var rep2 = reader.bits(3) + 3;
        for (i = 0; i < rep2; i++) lengths.push(0);
      } else {
        var rep3 = reader.bits(7) + 11;
        for (i = 0; i < rep3; i++) lengths.push(0);
      }
    }
    return {
      lit: makeHuff(lengths.slice(0, nlit)),
      dist: makeHuff(lengths.slice(nlit, nlit + ndist))
    };
  }

  function jsInflate(bytes) {
    if (!bytes || !bytes.length) throw error('Порожня сторінка Moon', 502);
    var off = 0;
    if (bytes.length >= 2 && (bytes[0] & 15) === 8) {
      var hdr = (bytes[0] << 8) + bytes[1];
      if (hdr % 31 === 0) {
        off = 2;
        if (bytes[1] & 32) off += 4;
      }
    }
    var reader = new BitReader(bytes, off * 8);
    var out = [];
    var bfinal = 0;
    while (!bfinal) {
      bfinal = reader.bits(1);
      var btype = reader.bits(2);
      if (btype === 0) {
        reader.align();
        var len = reader.bits(16);
        var nlen = reader.bits(16);
        if ((len ^ 65535) !== nlen) throw error('Не вдалося розпакувати сторінку Moon', 502);
        var s;
        for (s = 0; s < len; s++) out.push(reader.bits(8));
      } else if (btype === 1 || btype === 2) {
        var tables = btype === 1 ? fixedTables() : dynamicTables(reader);
        var sym;
        while (true) {
          sym = tables.lit.decode(reader);
          if (sym === 256) break;
          if (sym < 256) {
            out.push(sym);
          } else {
            var li = sym - 257;
            if (li < 0 || li >= LEN_BASE.length) throw error('Не вдалося розпакувати сторінку Moon', 502);
            var length = LEN_BASE[li] + (LEN_EXTRA[li] ? reader.bits(LEN_EXTRA[li]) : 0);
            var di = tables.dist.decode(reader);
            if (di < 0 || di >= DIST_BASE.length) throw error('Не вдалося розпакувати сторінку Moon', 502);
            var dist = DIST_BASE[di] + (DIST_EXTRA[di] ? reader.bits(DIST_EXTRA[di]) : 0);
            if (dist <= 0 || dist > out.length) throw error('Не вдалося розпакувати сторінку Moon', 502);
            var start = out.length - dist;
            var c;
            for (c = 0; c < length; c++) out.push(out[start + c]);
          }
          if (out.length > 8 * 1024 * 1024) throw error('Сторінка Moon занадто велика', 502);
        }
      } else {
        throw error('Не вдалося розпакувати сторінку Moon', 502);
      }
    }
    return new Uint8Array(out);
  }

  function inflateBytes(bytes, mode) {
    var use = mode || inflateMode;
    if (use !== 'js') {
      var zlib = nodeRequire('zlib');
      if (zlib && zlib.inflateSync) {
        try {
          return Promise.resolve(new Uint8Array(zlib.inflateSync(Buffer.from(bytes))));
        } catch (e) {
          try {
            return Promise.resolve(new Uint8Array(zlib.inflateRawSync(Buffer.from(bytes))));
          } catch (e2) {}
        }
      }
      if (use !== 'node' && typeof DecompressionStream === 'function' && typeof Blob !== 'undefined' && typeof Response !== 'undefined') {
        return new Promise(function (resolve, reject) {
          try {
            var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
            new Response(stream).arrayBuffer().then(function (buf) {
              resolve(new Uint8Array(buf));
            }, function () {
              try {
                resolve(jsInflate(bytes));
              } catch (e3) {
                reject(e3);
              }
            });
          } catch (e4) {
            try {
              resolve(jsInflate(bytes));
            } catch (e5) {
              reject(e5);
            }
          }
        });
      }
    }
    try {
      return Promise.resolve(jsInflate(bytes));
    } catch (e6) {
      return Promise.reject(e6);
    }
  }

  function subtleCrypto() {
    try {
      if (typeof crypto !== 'undefined' && crypto.subtle) return crypto.subtle;
    } catch (e) {}
    var nc = nodeRequire('crypto');
    if (nc && nc.webcrypto && nc.webcrypto.subtle) return nc.webcrypto.subtle;
    return null;
  }

  function aesGcm(key, iv, data) {
    var subtle = subtleCrypto();
    if (subtle) {
      return subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['decrypt']).then(function (k) {
        return subtle.decrypt({ name: 'AES-GCM', iv: iv }, k, data);
      }).then(function (buf) {
        return new Uint8Array(buf);
      });
    }
    var nc = nodeRequire('crypto');
    if (nc && nc.createDecipheriv) {
      return new Promise(function (resolve, reject) {
        try {
          var decipher = nc.createDecipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(iv));
          var tag = data.subarray(data.length - 16);
          var enc = data.subarray(0, data.length - 16);
          decipher.setAuthTag(Buffer.from(tag));
          var out = Buffer.concat([decipher.update(Buffer.from(enc)), decipher.final()]);
          resolve(new Uint8Array(out));
        } catch (e) {
          reject(error('Не вдалося розшифрувати плеєр Moon', 502));
        }
      });
    }
    return Promise.reject(error('AES-GCM недоступний у цьому плеєрі', 501));
  }

  function moonParams(script) {
    var slice = String(script || '').match(/\.slice\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
    var key = String(script || '').match(/atob\(\s*['"]([^'"]+)['"]\s*\)/);
    if (!slice || !key) return null;
    var start = parseInt(slice[1], 10);
    var end = parseInt(slice[2], 10);
    if (!(end - start === 32)) return null;
    return { start: start, end: end, key: key[1] };
  }

  function decryptMoon(html, mode) {
    var payloadMatch = String(html).match(/<script[^>]*type=["']application\/octet-stream["'][^>]*>([\s\S]*?)<\/script>/i);
    var scriptMatch = String(html).match(/<script>([\s\S]*?)<\/script>/i);
    if (!payloadMatch) return Promise.reject(error('Сторінка Moon без зашифрованого блока', 502));
    var params = moonParams(scriptMatch && scriptMatch[1]) || MOON_FALLBACK;
    var buf = b64decode(payloadMatch[1]);
    if (buf.length < params.end + 16) {
      params = MOON_FALLBACK;
    }
    if (buf.length < params.end + 16) return Promise.reject(error('Блок Moon коротший, ніж очікувалось', 502));
    var keyPart = buf.subarray(params.start, params.end);
    var constKey = b64decode(params.key);
    if (constKey.length < 32 || keyPart.length < 32) return Promise.reject(error('Ключ Moon не зійшовся', 502));
    var key = new Uint8Array(32);
    var i;
    for (i = 0; i < 32; i++) key[i] = constKey[i] ^ keyPart[i];
    var rest = concatBytes(buf.subarray(0, params.start), buf.subarray(params.end));
    var iv = rest.subarray(0, 12);
    var data = rest.subarray(12);
    return aesGcm(key, iv, data).then(function (plain) {
      return inflateBytes(plain, mode);
    }).then(function (page) {
      return bytesToString(page);
    });
  }

  function rollingXor(bytes) {
    if (!bytes || bytes.length < 34) return '';
    var seed = bytes[0];
    var key = bytes.subarray(1, 33);
    var out = new Uint8Array(bytes.length - 33);
    var roll = seed;
    var i;
    for (i = 0; i < out.length; i++) {
      var k = key[i % 32];
      out[i] = bytes[i + 33] ^ k ^ roll;
      roll = (bytes[i + 33] + k) & 255;
    }
    return bytesToString(out);
  }

  function xorString(b64, key) {
    var bytes = b64decode(b64);
    var out = '';
    var i;
    for (i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i] ^ key.charCodeAt(i % key.length));
    try {
      return decodeURIComponent(escape(out));
    } catch (e) {
      return out;
    }
  }

  function longestAtob(text) {
    var re = /atob\(\s*["']([A-Za-z0-9+/=]{80,})["']\s*\)/g;
    var best = '';
    var m;
    while ((m = re.exec(text))) {
      if (m[1].length > best.length) best = m[1];
    }
    return best;
  }

  function firstM3u8(text) {
    var m = String(text || '').match(/https?:\/\/[^'"\s<>]+?\.m3u8[^'"\s<>]*/i);
    return m ? m[0] : '';
  }

  function extractMoonStream(pageHtml) {
    var direct = firstM3u8(pageHtml);
    if (direct) return { url: direct, poster: '' };
    var blob = longestAtob(pageHtml);
    var inner = blob ? rollingXor(b64decode(blob)) : pageHtml;
    var keyMatch = inner.match(/var\s+k\s*=\s*["']([^"']+)["']/);
    var videoMatch = inner.match(/rawVideo\s*=\s*[A-Za-z0-9_]+\(\s*["']([^"']+)["']\s*\)/);
    var posterMatch = inner.match(/rawPoster\s*=\s*[A-Za-z0-9_]+\(\s*["']([^"']+)["']\s*\)/);
    var url = '';
    if (keyMatch && videoMatch) url = xorString(videoMatch[1], keyMatch[1]);
    if (!url || url.indexOf('http') !== 0) url = firstM3u8(inner);
    var poster = '';
    if (keyMatch && posterMatch) poster = xorString(posterMatch[1], keyMatch[1]);
    if (!url) {
      return {
        url: '',
        poster: poster,
        reason: 'прямий потік Moon не знайдено (лише сторінка плеєра)'
      };
    }
    return { url: url, poster: poster.indexOf('http') === 0 ? poster : '' };
  }

  function decodeMoonPage(html, options) {
    options = options || {};
    var mode = options.inflateMode || inflateMode;
    if (String(html).indexOf('application/octet-stream') < 0) {
      return Promise.resolve(extractMoonStream(html));
    }
    return decryptMoon(html, mode).then(function (page) {
      var found = extractMoonStream(page);
      found.page = page;
      return found;
    });
  }

  /* ---------- PlayerJS: Ashdi, Tortuga, HDVB, Monstro, плеєр UAKino ---------- */

  var ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', bull: '•' };

  function decodeEntities(s) {
    return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, function (m, e) {
      if (e.charAt(0) === '#') {
        var code = e.charAt(1) === 'x' || e.charAt(1) === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        if (!(code > 0) || code > 0xFFFF) return m;
        return String.fromCharCode(code);
      }
      var v = ENTITIES[e.toLowerCase()];
      return v === undefined ? m : v;
    });
  }

  function stripTags(s) {
    return decodeEntities(String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  }

  function attr(tag, name) {
    var m = String(tag || '').match(new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
    if (!m) return null;
    return decodeEntities(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4]);
  }

  function absUrl(href, base) {
    if (!href) return '';
    var url = decodeEntities(String(href).trim()).replace(/\\\//g, '/');
    if (!url || /^(javascript|data|mailto|#)/i.test(url)) return '';
    if (url.indexOf('//') === 0) return 'https:' + url;
    if (/^https?:\/\//i.test(url)) return url;
    var origin = originOf(base);
    if (!origin) return '';
    if (url.charAt(0) === '/') return origin + url;
    var dir = String(base).split(/[?#]/)[0].replace(/[^\/]*$/, '');
    return dir + url;
  }

  function pathOf(url) {
    var m = String(url || '').match(/^https?:\/\/[^\/]+(\/[^?#]*)?/i);
    return m ? (m[1] || '/') : '';
  }

  function binaryString(b64) {
    var bytes = b64decode(b64);
    var s = '';
    var i;
    for (i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  /* PlayerJS «#2…»: base64, у який вставлено сміттєві шматки «//base64(xx_hex)». */
  function decodePlayerjs(file) {
    if (!/^#2/.test(String(file || ''))) return null;
    var s = String(file).slice(2).replace(/\\\//g, '/');
    function isTrash(chunk) {
      try {
        return /^[a-z]{2,12}_[0-9a-f]{16,64}$/i.test(binaryString(chunk));
      } catch (e) {
        return false;
      }
    }
    function removeOne() {
      var runs = [];
      var re = /\/\/([A-Za-z0-9+]+={0,2})/g;
      var m;
      while ((m = re.exec(s))) {
        runs.push({ at: m.index, run: m[1] });
        re.lastIndex = m.index + 1;
      }
      var i;
      for (i = 0; i < runs.length; i++) {
        if (/=$/.test(runs[i].run) && isTrash(runs[i].run)) {
          s = s.slice(0, runs[i].at) + s.slice(runs[i].at + 2 + runs[i].run.length);
          return true;
        }
      }
      for (i = 0; i < runs.length; i++) {
        var r = runs[i];
        var len;
        for (len = r.run.length - r.run.length % 4; len >= 8; len -= 4) {
          if (isTrash(r.run.slice(0, len))) {
            s = s.slice(0, r.at) + s.slice(r.at + 2 + len);
            return true;
          }
        }
      }
      return false;
    }
    var guard;
    for (guard = 0; guard < 200 && removeOne(); guard++) {}
    var out = '';
    try {
      out = bytesToString(b64decode(s));
    } catch (e) {
      return null;
    }
    return /^\s*(\[|https?:|\{|\/\/)/.test(out) ? out : null;
  }

  function jsString(html, key) {
    var re = new RegExp('[\\s,{]["\']?' + key + '["\']?\\s*:\\s*([\'"])((?:\\\\.|(?!\\1)[\\s\\S])*)\\1');
    var m = String(html || '').match(re);
    if (!m) return null;
    return m[2].replace(/\\(.)/g, function (s, c) {
      return c === 'n' ? '\n' : c;
    });
  }

  function seasonOf(s) {
    s = String(s || '');
    if (/\d+\s*[-–]\s*\d+[\s_-]*(сезон|sezon)/i.test(s)) return null;
    var m = s.match(/(?:сезон|season|sezon)[\s_-]*(\d+)|(\d+)(?:st|nd|rd|th|-?й)?[\s_-]*(?:сезон|sezon|season)/i);
    return m ? Number(m[1] || m[2]) : null;
  }

  function episodeOf(s) {
    var m = String(s || '').match(/(\d+)\s*(?:сері|серия|епізод|эпизод|episode|ep\b)|(?:сері[яї]|серия|епізод|episode|ep)\s*(\d+)|^\s*(\d+)\b/i);
    return m ? Number(m[1] || m[2] || m[3]) : null;
  }

  function flattenFolders(nodes, path, out) {
    var i;
    for (i = 0; i < (nodes || []).length; i++) {
      var n = nodes[i] || {};
      if (n.folder && n.folder.length !== undefined) flattenFolders(n.folder, path.concat(String(n.title || '').trim()), out);
      else if (n.file) out.push({ path: path, title: String(n.title || '').trim(), file: n.file, subtitle: n.subtitle || '', poster: n.poster || '' });
    }
    return out;
  }

  function parsePlayerjs(html) {
    var file = jsString(html, 'file');
    if (!file) return null;
    var subtitle = jsString(html, 'subtitle') || '';
    var poster = jsString(html, 'poster') || '';
    var trimmed = file.trim();
    if (trimmed.charAt(0) === '#') {
      var decoded = decodePlayerjs(trimmed);
      if (!decoded) return null;
      trimmed = decoded.trim();
    }
    if (/^\[\s*\{/.test(trimmed)) {
      var data;
      try {
        data = JSON.parse(trimmed);
      } catch (e) {
        return null;
      }
      return { folders: flattenFolders(data, [], []), poster: poster };
    }
    return { file: trimmed, subtitle: subtitle, poster: poster };
  }

  /* «[1080p]url1 or url2,[720p]url3» → {url, quality:{…}} */
  function parseQualities(str) {
    var out = {};
    var order = [];
    var parts = String(str || '').split(/,(?=\s*(?:\[|https?:|\/\/))/);
    var i;
    for (i = 0; i < parts.length; i++) {
      var part = parts[i].trim();
      if (!part) continue;
      var m = part.match(/^\[([^\]]*)\](.+)$/);
      var label = m ? m[1] : 'auto';
      var url = (m ? m[2] : part).split(' or ')[0].trim();
      if (url.indexOf('//') === 0) url = 'https:' + url;
      if (!/^https?:/i.test(url)) continue;
      if (!out[label]) {
        out[label] = url;
        order.push(label);
      }
    }
    return { map: out, order: order };
  }

  function parseSubtitles(str) {
    var out = [];
    if (!str) return out;
    var parts = String(str).split(/,(?=\s*\[)/);
    var i;
    for (i = 0; i < parts.length; i++) {
      var m = parts[i].trim().match(/^\[([^\]]*)\](.+)$/);
      var url = (m ? m[2] : parts[i]).trim();
      if (url.indexOf('//') === 0) url = 'https:' + url;
      if (/^https?:/i.test(url)) out.push({ label: m ? m[1] : 'Субтитри', url: url });
    }
    return out;
  }

  function toStream(file, subtitle) {
    var q = parseQualities(file);
    if (!q.order.length) return null;
    var best = q.order.slice().sort(function (a, b) {
      return (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0);
    })[0];
    var quality = null;
    if (q.order.length > 1) {
      quality = {};
      var i;
      for (i = 0; i < q.order.length; i++) quality[q.order[i]] = q.map[q.order[i]];
    }
    return { url: q.map[best], quality: quality, subtitles: parseSubtitles(subtitle) };
  }

  function playerName(url) {
    var h = hostOf(url);
    if (/ashdi/.test(h)) return 'Ashdi';
    if (/moon/.test(h)) return 'Moon';
    if (/fenix/.test(h)) return 'Fenix';
    if (/tortuga/.test(h)) return 'Tortuga';
    if (/hdvb/.test(h)) return 'HDVB';
    if (/zetvideo/.test(h)) return 'Zetvideo';
    if (/monstro/.test(h)) return 'Monstro';
    if (/uakino/.test(h)) return 'UAKino';
    return h.replace(/^www\./, '') || 'Плеєр';
  }

  /* Вибір серії з папок PlayerJS за сезоном/серією/озвучкою. */
  function pickFolder(folders, selection) {
    selection = selection || {};
    var best = null;
    var bestScore = -1;
    var i;
    for (i = 0; i < folders.length; i++) {
      var f = folders[i];
      var score = 0;
      if (selection.episode && episodeOf(f.title) === Number(selection.episode)) score += 4;
      if (selection.season && seasonOf(f.path.join(' ')) === Number(selection.season)) score += 2;
      if (selection.voice && norm(f.path.join(' ')).indexOf(norm(selection.voice)) >= 0) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = f;
      }
    }
    return best;
  }

  function playerStreamFromHtml(html, url, selection) {
    var p = parsePlayerjs(html);
    var name = playerName(url);
    if (p && p.folders && p.folders.length) {
      var f = pickFolder(p.folders, selection);
      var s = f ? toStream(f.file, f.subtitle) : null;
      if (s) {
        s.player = name;
        s.poster = f.poster || '';
        return s;
      }
    }
    if (p && p.file) {
      var st = toStream(p.file, p.subtitle);
      if (st) {
        st.player = name;
        st.poster = p.poster || '';
        return st;
      }
    }
    var m = String(html).match(/["'](https?:\/\/[^"'\s<>]+?\.(?:m3u8|mp4)(?:\?[^"'\s<>]*)?)["']/i);
    if (m) return { url: m[1], player: name };
    return null;
  }

  /* Будь-який iframe-плеєр на PlayerJS. Ashdi — окремий випадок цього ж розбору. */
  function resolvePlayerjs(url, fetchImpl, options) {
    options = options || {};
    var referer = options.referer || (originOf(url) + '/');
    return fetchImpl(url, {
      referer: referer,
      origin: originOf(referer),
      accept: 'text/html,*/*',
      headers: { 'User-Agent': BROWSER_UA }
    }).then(function (html) {
      if (/Контент недоступний|Плеєр недоступний|Файл не знайдено|File not found|Video not found/i.test(String(html).slice(0, 20000)) && !jsString(html, 'file')) {
        return { url: url, player: playerName(url), external: true, reason: 'відео прибрали з плеєра ' + playerName(url) };
      }
      var s = playerStreamFromHtml(html, url, options.selection);
      if (s) {
        if (!s.referer) s.referer = originOf(url) + '/';
        return s;
      }
      return { url: url, player: playerName(url), external: true, reason: 'прямий потік ' + playerName(url) + ' не знайдено' };
    });
  }

  function resolveAshdi(url, fetchImpl, options) {
    return resolvePlayerjs(url, fetchImpl, options).then(function (s) {
      s.player = 'Ashdi';
      return s;
    });
  }

  function extractAssignedJson(html, name) {
    var mark = 'window.' + name;
    var at = String(html).indexOf(mark);
    if (at < 0) return null;
    var i = String(html).indexOf('{', at);
    if (i < 0) return null;
    var depth = 0;
    var inStr = false;
    var esc = false;
    var j;
    for (j = i; j < html.length; j++) {
      var c = html.charAt(j);
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (!depth) {
          try {
            return JSON.parse(html.slice(i, j + 1));
          } catch (e) {
            return null;
          }
        }
      }
    }
    return null;
  }

  function parseFenix(url) {
    var m = String(url).match(/^(https?:\/\/[^\/]+)\/embed\/([^?#]+)/i);
    if (!m) return null;
    var q = {};
    var qs = (String(url).split('?')[1] || '').split('#')[0];
    var parts = qs ? qs.split('&') : [];
    var i;
    for (i = 0; i < parts.length; i++) {
      var kv = parts[i].split('=');
      if (!kv[0]) continue;
      try {
        q[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
      } catch (e) {
        q[kv[0]] = kv[1] || '';
      }
    }
    var slug = '';
    try {
      var payload = JSON.parse(bytesToString(b64decode(m[2].split('.')[0])));
      slug = payload.s || payload.slug || '';
    } catch (e2) {}
    return {
      origin: m[1],
      code: m[2],
      ep: q.ep || '1',
      edition: q.edition || 'tv',
      slug: slug
    };
  }

  function withMediaToken(url, access) {
    if (!url) return '';
    if (!access || !access.token) return url;
    if (url.indexOf('token=') >= 0) return url;
    var origin = access.origin || '';
    if (url.charAt(0) === '/' && origin) url = trimSlash(origin) + url;
    if (origin && url.indexOf(origin) !== 0) return url;
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'token=' + encodeURIComponent(access.token);
  }

  function pickFenixTrack(episode, want) {
    var tracks = episode && episode.tracks ? episode.tracks : [];
    var wantN = norm(want);
    var i;
    if (wantN) {
      for (i = 0; i < tracks.length; i++) {
        if (norm(tracks[i].label) === wantN) return tracks[i];
      }
      for (i = 0; i < tracks.length; i++) {
        var label = norm(tracks[i].label);
        if (label && (label.indexOf(wantN) >= 0 || wantN.indexOf(label) >= 0)) return tracks[i];
      }
    }
    for (i = 0; i < tracks.length; i++) if (tracks[i].is_default) return tracks[i];
    return tracks[0] || null;
  }

  function resolveFenix(url, fetchImpl, selection) {
    var parts = parseFenix(url);
    if (!parts) return Promise.resolve({ url: url, player: 'Fenix', external: true, reason: 'невідомий формат Fenix' });
    var ep = (selection && selection.episode) || parts.ep || '1';
    var edition = (selection && selection.edition) || parts.edition || 'tv';
    var trackName = (selection && (selection.track || selection.translation)) || '';
    return fetchImpl(url, {
      referer: ANIMEON + '/',
      origin: ANIMEON,
      accept: 'text/html'
    }).then(function (html) {
      var access = extractAssignedJson(html, 'FENIX_MEDIA_ACCESS');
      var token = '';
      var tm = html.match(/"playback"\s*:\s*\{[^}]*"token"\s*:\s*"([^"]+)"/);
      if (tm) token = tm[1];
      var slug = parts.slug;
      var sm = html.match(/"slug"\s*:\s*"([^"]+)"/);
      if (sm) slug = sm[1];
      function open() {
        if (token && slug) return Promise.resolve({ token: token, slug: slug });
        return fetchImpl(parts.origin + '/api/playback/open', {
          method: 'POST',
          body: JSON.stringify({ code: parts.code }),
          referer: parts.origin + '/',
          origin: parts.origin,
          accept: 'application/json',
          headers: { 'Content-Type': 'application/json' }
        }).then(function (text) {
          var data = parseJson(text);
          return {
            token: data.playback && data.playback.token,
            slug: data.slug || slug
          };
        });
      }
      return open().then(function (info) {
        if (!info.token || !info.slug) throw error('Fenix не видав доступ до потоку', 502);
        var api = parts.origin + '/api/playback/' + encodeURIComponent(info.slug) + '/episodes/' + encodeURIComponent(edition) + '/' + encodeURIComponent(ep);
        return fetchImpl(api, {
          referer: parts.origin + '/',
          origin: parts.origin,
          accept: 'application/json',
          headers: { 'X-Fenix-Playback': info.token }
        });
      }).then(function (text) {
        var data = parseJson(text);
        var episode = data.episode || {};
        var track = pickFenixTrack(episode, trackName);
        var raw = '';
        var codec = '';
        if (track && track.cast_avc_url) {
          raw = track.cast_avc_url;
          codec = 'avc';
        } else if (episode.cast_avc_url) {
          raw = episode.cast_avc_url;
          codec = 'avc';
        } else if (track && track.hls_url) {
          raw = track.hls_url;
          codec = track.video_codec || '';
        } else {
          raw = episode.hls_master_url || '';
          codec = episode.video_codec || '';
        }
        var play = withMediaToken(raw, access);
        if (!play) throw error('Fenix не повернув посилання на відео', 502);
        if (play.indexOf('token=') < 0 && /fenixplay\.xyz/i.test(play)) throw error('Fenix не видав токен медіа', 502);
        var subs = [];
        var list = episode.subtitles || [];
        var i;
        for (i = 0; i < list.length; i++) {
          var u = withMediaToken(list[i].url, access);
          if (u) subs.push({ label: list[i].label || list[i].language || 'Субтитри', url: u });
        }
        return {
          url: play,
          player: 'Fenix',
          subtitles: subs,
          referer: parts.origin + '/',
          codec: codec
        };
      });
    });
  }

  function resolveMoon(url, fetchImpl, options) {
    var clean = String(url).split('?')[0];
    if (clean.charAt(clean.length - 1) !== '/') clean += '/';
    var referer = (options && options.referer) || (ANIMEON + '/');
    return fetchImpl(clean, {
      referer: referer,
      origin: originOf(referer) || ANIMEON,
      accept: 'text/html'
    }).then(function (html) {
      if (html && html.charAt(0) === '{') {
        var data = parseJson(html);
        var direct = data.videoUrl || data.url || data.hls || '';
        if (direct && playerKind(direct) === 'direct') return { url: direct, player: 'Moon', referer: originOf(clean) + '/' };
      }
      return decodeMoonPage(html, options).then(function (decoded) {
        if (decoded.url) {
          return { url: decoded.url, player: 'Moon', poster: decoded.poster || '', referer: originOf(clean) + '/' };
        }
        return {
          url: url,
          player: 'Moon',
          external: true,
          reason: decoded.reason || 'прямий потік Moon не знайдено'
        };
      });
    });
  }

  function resolveVideo(url, options) {
    options = options || {};
    var fetchImpl = options.fetchText || fetchText;
    var kind = playerKind(url);
    if (!url) return Promise.reject(error('Порожнє посилання на відео', 404));
    if (kind === 'direct') return Promise.resolve({ url: url, player: 'direct' });
    if (kind === 'ashdi') return resolveAshdi(url, fetchImpl, options);
    if (kind === 'fenix') return resolveFenix(url, fetchImpl, options.selection);
    if (kind === 'moon') return resolveMoon(url, fetchImpl, options);
    /* Невідомий iframe: пробуємо як PlayerJS, інакше віддаємо сторінку плеєра. */
    return resolvePlayerjs(url, fetchImpl, options).then(function (s) {
      if (s.external) s.player = 'iframe';
      return s;
    }, function () {
      return { url: url, player: 'iframe', external: true, reason: 'невідомий плеєр' };
    });
  }

  function movieQueries(movie) {
    movie = movie || {};
    var list = [];
    function add(s) {
      s = String(s || '').trim();
      if (s.length >= 2 && list.indexOf(s) < 0) list.push(s);
    }
    add(movie.title);
    add(movie.name);
    add(movie.original_title);
    add(movie.original_name);
    var i;
    for (i = 0; i < list.length; i++) {
      var short = list[i].split(/[:–—]/)[0].trim();
      add(short);
    }
    return list;
  }

  /* Українська й англійська назви з TMDB: Lampa часто показує картку російською,
     а українські сайти російських назв не знають. */
  function tmdbTitles(movie) {
    return new Promise(function (resolve) {
      try {
        var L = root.Lampa;
        movie = movie || {};
        if (!L || !L.TMDB || !L.TMDB.api || !L.TMDB.key || !movie.id || !L.Reguest) return resolve([]);
        if (movie.source && movie.source !== 'tmdb' && movie.source !== 'cub') return resolve([]);
        var type = movieSerial(movie) ? 'tv' : 'movie';
        var url = L.TMDB.api(type + '/' + movie.id + '?api_key=' + L.TMDB.key() + '&language=uk-UA&append_to_response=translations,alternative_titles');
        var net = new L.Reguest();
        net.timeout(8000);
        net.silent(url, function (json) {
          try {
            if (typeof json === 'string') json = JSON.parse(json);
            var out = [];
            var push = function (t) {
              t = String(t || '').trim();
              if (t && out.indexOf(t) < 0) out.push(t);
            };
            push(json.title || json.name);
            var tr = json.translations && json.translations.translations || [];
            var i;
            for (i = 0; i < tr.length; i++) {
              if (tr[i].iso_639_1 === 'uk' && tr[i].data) push(tr[i].data.title || tr[i].data.name);
            }
            for (i = 0; i < tr.length; i++) {
              if (tr[i].iso_639_1 === 'en' && tr[i].data) push(tr[i].data.title || tr[i].data.name);
            }
            push(json.original_title || json.original_name);
            var alt = json.alternative_titles ? (json.alternative_titles.titles || json.alternative_titles.results || []) : [];
            for (i = 0; i < alt.length; i++) if (alt[i].iso_3166_1 === 'UA') push(alt[i].title);
            resolve(out);
          } catch (e) {
            resolve([]);
          }
        }, function () {
          resolve([]);
        });
      } catch (e) {
        resolve([]);
      }
    });
  }

  /* Спершу українські назви, далі оригінал; російські — лише якщо інших немає. */
  function mergeQueries(extra, base) {
    var list = [];
    var ru = [];
    var all = (extra || []).concat(base || []);
    var i;
    for (i = 0; i < all.length; i++) {
      var q = String(all[i] || '').trim();
      if (q.length < 2 || list.indexOf(q) >= 0 || ru.indexOf(q) >= 0) continue;
      if (isRussian(q) || (/[а-яё]/i.test(q) && !/[іїєґ]/i.test(q) && extra && extra.length && extra.indexOf(q) < 0)) ru.push(q);
      else list.push(q);
    }
    for (i = 0; i < list.length; i++) {
      var short = list[i].split(/[:–—]/)[0].trim();
      if (short.length >= 2 && list.indexOf(short) < 0) list.push(short);
    }
    return list.length ? list : ru;
  }

  function movieYear(movie) {
    movie = movie || {};
    var s = movie.release_date || movie.first_air_date || movie.year || '';
    var m = String(s).match(/(19|20)\d{2}/);
    return m ? m[0] : '';
  }

  function movieTitle(movie) {
    movie = movie || {};
    return movie.title || movie.name || movie.original_title || movie.original_name || '';
  }

  function movieSerial(movie) {
    movie = movie || {};
    if (movie.number_of_seasons || movie.first_air_date || (movie.name && !movie.title)) return true;
    if (movie.release_date || movie.title) return false;
    return undefined;
  }

  /* ================= DLE-рушій: спільний для восьми сайтів ================= */

  function sourceConfig(id) {
    var i;
    for (i = 0; i < SOURCES.length; i++) if (SOURCES[i].id === id) return SOURCES[i];
    return null;
  }

  function normalizeTitle(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/['ʼ’`]/g, '').replace(/[^0-9a-z\u00c0-\u024f\u0400-\u04ff]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /* Назва без сезону, частини й року: «Ван Піс 2 сезон (2001)» → «ван піс». */
  function baseTitle(s) {
    var n = normalizeTitle(s);
    var cut = n.replace(/\s*((\d+\s*)+сезон|сезон\s*\d+|season\s*\d+|\d+(st|nd|rd|th)?\s*season|частина\s*\d+|part\s*\d+).*$/, '').trim();
    var noYear = cut.replace(/\b(19|20)\d{2}\b/g, ' ').replace(/\s+/g, ' ').trim();
    return noYear || cut || n;
  }

  function isRussian(t) {
    t = String(t || '');
    if (/[ыэъё]/i.test(t)) return true;
    return /[а-я]/i.test(t) && !/[іїєґ]/i.test(t) && /[а-я](ая|ое|ые|ой|ого|ую|ться)(?![а-я])/i.test(t);
  }

  /* Варіанти назви: match — для оцінки, search — для запитів (без CJK і російських). */
  function titleVariants(list) {
    var all = [];
    function add(t) {
      t = String(t || '').replace(/\s+/g, ' ').trim();
      if (t.length >= 2 && all.indexOf(t) < 0) all.push(t);
    }
    var i;
    for (i = 0; i < list.length; i++) {
      var t = list[i];
      add(String(t || '').replace(/\s*[(\[][^)\]]*[)\]]\s*/g, ' '));
      add(t);
    }
    for (i = 0; i < all.length; i++) {
      var short = all[i].split(/[:–—]/)[0].trim();
      if (short.length >= 3) add(short);
    }
    var cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
    var search = [];
    for (i = 0; i < all.length; i++) if (!cjk.test(all[i]) && !isRussian(all[i])) search.push(all[i]);
    if (!search.length) for (i = 0; i < all.length; i++) if (!cjk.test(all[i])) search.push(all[i]);
    return { match: all, search: search.slice(0, 4) };
  }

  function altNames(item) {
    var names = String(item.title || '').split(/\s+\/\s+/);
    if (item.original) names = names.concat(String(item.original).split(/\s+\/\s+/));
    if (item.names) names = names.concat(item.names);
    var out = [];
    var i;
    for (i = 0; i < names.length; i++) if (names[i] && out.indexOf(names[i]) < 0) out.push(names[i]);
    return out;
  }

  function scoreDle(item, titles) {
    var qs = [];
    var i;
    for (i = 0; i < titles.length; i++) {
      var b0 = baseTitle(titles[i]);
      if (b0 && qs.indexOf(b0) < 0) qs.push(b0);
    }
    var names = altNames(item);
    var best = 0;
    var n;
    for (n = 0; n < names.length; n++) {
      var b = baseTitle(names[n]);
      if (!b) continue;
      var q;
      for (q = 0; q < qs.length; q++) {
        var s = 0;
        var qq = qs[q];
        if (b === qq) s = 100;
        else if ((' ' + b + ' ').indexOf(' ' + qq + ' ') >= 0) s = (b.indexOf(qq) === 0 ? 70 : 50);
        else if ((' ' + qq + ' ').indexOf(' ' + b + ' ') >= 0 && b.length > 3) s = 40;
        else {
          var words = qq.split(' ');
          var need = 0;
          var hit = 0;
          var w;
          for (w = 0; w < words.length; w++) {
            if (words[w].length <= 2) continue;
            need++;
            if ((' ' + b + ' ').indexOf(' ' + words[w] + ' ') >= 0) hit++;
          }
          if (need) s = Math.round(hit / need * 30);
        }
        if (s > best) best = s;
      }
    }
    return best;
  }

  function cleanTitle(t) {
    var v = decodeEntities(String(t || '')).replace(/^\s*(постер|poster)(\s+до)?\s+/i, '').replace(/^\s*дивитися\s+/i, '').replace(/\s+(онлайн|дивитис[ья]|дивитись|смотреть|українською)(\s.*)?$/i, '').replace(/\s+/g, ' ').trim();
    return /^(дивитис[ья]|дивитись|смотреть|watch|play|детальніше|більше|онлайн)$/i.test(v) ? '' : v;
  }

  function newsIdOf(url) {
    var m = pathOf(url).match(/\/(\d+)-[^\/]*\.html$/);
    return m ? m[1] : '';
  }

  function sameSite(url, source, host) {
    var h = hostOf(url).replace(/^www\./, '');
    if (!h) return false;
    if (h === hostOf(host).replace(/^www\./, '')) return true;
    if (source && source.hostRe && source.hostRe.test(h)) return true;
    var i;
    var mirrors = (source && source.mirrors) || [];
    for (i = 0; i < mirrors.length; i++) if (h === hostOf(mirrors[i]).replace(/^www\./, '')) return true;
    return false;
  }

  function cardIdOf(url, source) {
    var path = pathOf(url);
    if (!path) return '';
    if (/\/(page|tags|xfsearch|user|uploads|templates|engine)\//i.test(path)) return '';
    var id = newsIdOf(url);
    if (id) return 'n' + id;
    if (source && source.linkRe && source.linkRe.test(path)) return path;
    return '';
  }

  function typeOf(text, url) {
    var u = pathOf(url).toLowerCase();
    if (/\/(serials?|serialy|seriali|serial-[a-z]*|multserial[a-z]*|series|tv|anime-serial[a-z]*|cartoon-series)(\/|-)/.test(u) || /sezon|season/.test(u)) return 'serial';
    if (/\/(films?|filmy|filmi|movies?|multfilm[a-z]*|cartoons?|anime-film[a-z]*)(\/|-)/.test(u)) return 'film';
    var t = String(text || '');
    if (/\d+\s*сезон|сезон\s*\d+|\d+\s*сері[яї]|серії|аніме[\s-]*серіал|серіал/i.test(t)) return 'serial';
    if (/повнометраж|аніме[\s-]*фільм|мультфільм|\bфільм\b/i.test(t)) return 'film';
    return '';
  }

  function yearIn(text) {
    var t = String(text || '');
    var m = t.match(/xfsearch\/year\/((?:19|20)\d{2})/) || t.match(/((?:19|20)\d{2})\s*(?:р\.|рік|року)/) || t.match(/\(((?:19|20)\d{2})\)/) || t.match(/>\s*((?:19|20)\d{2})\s*(?:<|•|&bull;|,)/);
    return m ? Number(m[1]) : 0;
  }

  /* Картки з видачі пошуку DLE: посилання на новину + постер/назва/рік поруч. */
  function parseCards(html, source, host) {
    html = String(html || '');
    var marks = [];
    var re = /<a\b[^>]*>/gi;
    var m;
    while ((m = re.exec(html))) {
      var href = attr(m[0], 'href');
      if (!href) continue;
      var url = absUrl(href, host);
      if (!url || !sameSite(url, source, host)) continue;
      var id = cardIdOf(url, source);
      if (!id) continue;
      marks.push({ id: id, url: url, at: m.index, tag: m[0] });
    }
    var byId = {};
    var order = [];
    var i;
    for (i = 0; i < marks.length; i++) {
      var mk = marks[i];
      var end = Math.min(html.length, mk.at + 1800);
      var j;
      for (j = i + 1; j < marks.length; j++) {
        if (marks[j].id !== mk.id) {
          end = Math.min(end, marks[j].at);
          break;
        }
      }
      /* Початок картки буває перед посиланням (title-атрибут обгортки, постер). */
      var start = mk.at;
      var prevEnd = i > 0 && marks[i - 1].id !== mk.id ? marks[i - 1].at : -1;
      var back = html.lastIndexOf('<div', mk.at - 1);
      if (back > prevEnd && mk.at - back < 300) start = back;
      var win = html.slice(start, end);
      /* Остання картка не повинна захоплювати підвал і бокові блоки сайту. */
      var stop = win.slice(1).search(/<footer\b|<\/main>|<aside\b|<!--\s*(END|\/?dle|noindex)|<\/article>/i);
      if (stop > 0) win = win.slice(0, stop + 1);
      if (!byId[mk.id]) {
        byId[mk.id] = { id: mk.id, url: mk.url, tags: [], win: '' };
        order.push(mk.id);
      }
      byId[mk.id].tags.push(mk.tag);
      if (byId[mk.id].win.length < 6000) byId[mk.id].win += win;
    }
    var out = [];
    for (i = 0; i < order.length; i++) {
      var c = byId[order[i]];
      var card = cardFromWindow(c, source, host);
      if (card.title) out.push(card);
    }
    return out;
  }

  function cardFromWindow(c, source, host) {
    var win = c.win;
    var title = '';
    var original = '';
    var re = /<(\w+)\b([^>]*)>([\s\S]*?)<\/\1>/g;
    var m;
    var subtitleText = '';
    while ((m = re.exec(win))) {
      var cls = attr('<x' + m[2] + '>', 'class') || '';
      if (!cls) continue;
      var text = stripTags(m[3]);
      if (!text || text.length > 200) continue;
      if (/oname|original|orig-title|title-en|name-en|foriginal|subtitle/i.test(cls)) {
        if (!subtitleText) subtitleText = text;
        if (/закадров|дубляж|озвуч|субтитр|багатоголос|двоголос|одноголос|\bр\.,/i.test(text)) continue;
        var lat = text.split(/\s*(?:•|\|)\s*/);
        var k;
        for (k = 0; k < lat.length; k++) {
          if (!original && /[a-z]{3}/i.test(lat[k]) && !/[\u0400-\u04ff]/.test(lat[k]) && !/^\d+$/.test(lat[k])) original = lat[k].trim();
        }
        continue;
      }
      if (!title && /title|name-ru|card-link__text/i.test(cls) && !/tip|header|rating|th-episode|soon/i.test(cls)) title = cleanTitle(text);
    }
    if (!title) {
      var h = win.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
      if (h) title = cleanTitle(stripTags(h[1]));
    }
    var t;
    for (t = 0; !title && t < c.tags.length; t++) title = cleanTitle(attr(c.tags[t], 'title') || '');
    var img = null;
    var imgRe = /<img\b[^>]*>/gi;
    var im;
    while ((im = imgRe.exec(win))) {
      var src = attr(im[0], 'data-src') || attr(im[0], 'data-original') || attr(im[0], 'src') || '';
      if (!src || /default\.png|blank|spacer|\.svg|^data:/i.test(src)) continue;
      img = { tag: im[0], src: src };
      break;
    }
    if (!title && img) title = cleanTitle(attr(img.tag, 'alt') || '');
    if (!title) {
      var wrap = win.match(/^<div\b[^>]*\btitle=["']([^"']+)["']/i);
      if (wrap) title = cleanTitle(wrap[1]);
    }
    var parts = title.split(/\s+\/\s+/);
    if (!original && parts.length > 1) {
      var p;
      for (p = 1; p < parts.length; p++) if (/[a-z]{3}/i.test(parts[p])) original = parts[p];
    }
    var year = yearIn(win) || yearIn(title) || 0;
    if (!year) {
      var um = pathOf(c.url).match(/[-_]((?:19|20)\d{2})(?:[-_][a-z0-9]{1,3})?\.html$/i);
      if (um) year = Number(um[1]);
    }
    var type = typeOf(stripTags(win).slice(0, 300), c.url);
    return {
      id: c.id,
      url: c.url,
      title: title,
      original: original,
      poster: img ? absUrl(img.src, host) : '',
      year: year ? String(year) : '',
      type: type,
      season: seasonOf(title) || seasonOf(pathOf(c.url).replace(/[-_]/g, ' ')) || 0,
      soon: /th-soon|анонс|скоро\s+вийде/i.test(win)
    };
  }

  function searchCatalog(source, host, query, fetchImpl) {
    var q = String(query || '').trim();
    if (q.length < 2) return Promise.resolve([]);
    var story = encodeURIComponent(q);
    var attempts = source.searchPath ? [['GET', host + source.searchPath + story, null]] : [
      ['POST', host + '/index.php?do=search', 'do=search&subaction=search&search_start=0&full_search=0&result_from=1&story=' + story],
      ['GET', host + '/index.php?do=search&subaction=search&search_start=0&full_search=0&result_from=1&story=' + story, null]
    ];
    var errors = [];
    var answered = false;
    function attempt(i) {
      if (i >= attempts.length) {
        if (answered) return Promise.resolve([]);
        var err = error('Пошук не вдався: ' + errors.join('; '), errors.lastStatus || 0);
        return Promise.reject(err);
      }
      var a = attempts[i];
      var o = { method: a[0], referer: host + '/', accept: 'text/html,*/*' };
      if (a[2]) {
        o.body = a[2];
        o.headers = { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' };
      }
      return fetchImpl(a[1], o).then(function (html) {
        answered = true;
        var list = parseCards(html, source, host);
        if (list.length) return list;
        return attempt(i + 1);
      }, function (e) {
        errors.push(a[0] + ': ' + (e && e.message || e));
        errors.lastStatus = e && e.status || 0;
        return attempt(i + 1);
      });
    }
    return attempt(0);
  }

  function rankDle(items, titles, info) {
    info = info || {};
    var y = Number(info.year) || 0;
    var out = [];
    var i;
    for (i = 0; i < items.length; i++) {
      var copy = {};
      var k;
      for (k in items[i]) if (items[i].hasOwnProperty(k)) copy[k] = items[i][k];
      var s = scoreDle(copy, titles);
      var iy = Number(copy.year) || 0;
      if (y && iy && s > 0) {
        var d = Math.abs(iy - y);
        if (d === 0) s += 8;
        else if (d === 1) s += 4;
        else if (!(info.serial && copy.season > 1 && iy > y)) s -= 12;
      }
      if (info.serial !== undefined && info.serial !== null && copy.type && s > 0) {
        if ((copy.type === 'serial') !== !!info.serial) s -= 15;
      }
      if (copy.soon) s -= 5;
      copy.score = s;
      out.push(copy);
    }
    out.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if ((a.season || 0) !== (b.season || 0)) return (a.season || 0) - (b.season || 0);
      if (y) {
        var da = a.year ? Math.abs(Number(a.year) - y) : 99;
        var db = b.year ? Math.abs(Number(b.year) - y) : 99;
        if (da !== db) return da - db;
      }
      return 0;
    });
    var relevant = [];
    for (i = 0; i < out.length; i++) if (out[i].score >= 50) relevant.push(out[i]);
    /* Повнотекстовий пошук DLE знаходить і випадкові збіги в описах — їх не показуємо. */
    if (!relevant.length) for (i = 0; i < out.length; i++) if (out[i].score >= 30) relevant.push(out[i]);
    /* Сезони одного серіалу показуємо поруч, по порядку. */
    if (relevant.length > 1 && info.serial) {
      var top = baseTitle(altNames(relevant[0])[0]);
      var same = [];
      var rest = [];
      for (i = 0; i < relevant.length; i++) {
        if (relevant[i].score >= relevant[0].score - 15 && baseTitle(altNames(relevant[i])[0]) === top) same.push(relevant[i]);
        else rest.push(relevant[i]);
      }
      same.sort(function (a, b) {
        return (a.season || 1) - (b.season || 1);
      });
      relevant = same.concat(rest);
    }
    return relevant.slice(0, 24);
  }

  function parseYearFromPage(html) {
    var ld = String(html).match(/"dateCreated"\s*:\s*"((?:19|20)\d{2})/);
    var text = stripTags(String(html).replace(/<head[\s\S]*?<\/head>/i, ' '));
    var m = text.match(/(?:^|[^а-яіїєґa-z])(?:Рік|Год|Прем['ʼ’]?єра|Дата виходу)(?: виходу| выхода| випуску)?(?: аніме| фільму| серіалу)?\s*:\s*((?:19|20)\d{2})/i);
    if (m) return Number(m[1]);
    /* Посилання на рік беремо з блоку інформації, а не з бокових списків. */
    var x = String(html).match(/<li\b[^>]*>\s*<span>\s*Рік:?\s*<\/span>\s*<a[^>]*xfsearch\/(?:year|god)\/((?:19|20)\d{2})/i) || String(html).match(/xfsearch\/(?:year|god)\/((?:19|20)\d{2})/);
    if (x) return Number(x[1]);
    if (ld) return Number(ld[1]);
    var title = (String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
    var t = title.match(/(?:^|\D)((?:19|20)\d{2})(?!\d)/);
    return t ? Number(t[1]) : 0;
  }

  function pageNames(html) {
    var out = [];
    function add(t) {
      var parts = String(t || '').split(/\s+\/\s+/);
      var i;
      for (i = 0; i < parts.length; i++) {
        var n = cleanTitle(stripTags(parts[i]));
        if (n && n.length < 120 && out.indexOf(n) < 0) out.push(n);
      }
    }
    var m;
    var cls = /<(div|span|h2|h3|p)\b[^>]*class=["'][^"']*(original-title|origintitle|oname|orig-title|title-original|alt-title|header-subtitle|foriginal|pmovie__original-title)[^"']*["'][^>]*>([\s\S]*?)<\/\1>/gi;
    while ((m = cls.exec(html))) add(m[3]);
    var h1 = String(html).match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1) add(stripTags(h1[1]));
    var field = />\s*(Оригінальна\s+назва|Назва\s+англійською|Англійська\s+назва|Оригінал|Original\s+title|Альтернативна\s+назва)\s*:?\s*(?:<[^>]*>\s*)*([^<]{2,120})/gi;
    while ((m = field.exec(html))) add(m[2]);
    return out;
  }

  var PLAYER_SKIP = /youtube|youtu\.be|vimeo|facebook|twitter|t\.me|telegram|google|doubleclick|\/trailers?\/|trailer|\.(js|css|png|jpe?g|webp|gif|svg|ico)(\?|$)/i;
  var PLAYER_URL = /(?:https?:)?\/\/(?:[a-z0-9-]+\.)*(?:ashdi\.vip|tortuga\.[a-z]+|zetvideo\.net|[a-z0-9-]*hdvb[a-z0-9-]*\.[a-z]+|moonanime\.[a-z]+|monstro\.[a-z]+)\/[^"'\s<>\\]+/gi;

  function parsePlayersOnPage(html, host, source) {
    html = String(html || '');
    var iframes = [];
    var seen = [];
    var trailer = false;
    function add(src) {
      if (!src || iframes.indexOf(src) >= 0) return;
      var h = hostOf(src);
      if (h && seen.indexOf(h) < 0) seen.push(h);
      if (PLAYER_SKIP.test(src)) {
        if (/youtube|youtu\.be|trailer/i.test(src)) trailer = true;
        return;
      }
      if (sameSite(src, source, host) && !/player|embed|video|iframe/i.test(pathOf(src))) return;
      iframes.push(src);
    }
    var re = /<iframe\b[^>]*>/gi;
    var m;
    while ((m = re.exec(html))) add(absUrl(attr(m[0], 'data-src') || attr(m[0], 'src') || '', host));
    var loose = html.match(PLAYER_URL) || [];
    var i;
    for (i = 0; i < loose.length; i++) add(absUrl(loose[i].replace(/&amp;/g, '&'), host));
    var playlist = null;
    var ajax = html.match(/<div\b[^>]*class=["'][^"']*playlists-ajax[^"']*["'][^>]*>/i);
    if (ajax) {
      var nid = attr(ajax[0], 'data-news_id');
      if (nid) playlist = { newsId: nid, xfield: attr(ajax[0], 'data-xfname') || 'playlist' };
    }
    return { iframes: iframes, seen: seen, trailer: trailer, playlist: playlist };
  }

  /* Плейлист DLE (playlists.php): <li data-id="0_1">Озвучка</li> … <li data-file data-id>Серія</li> */
  function parsePlaylistHtml(body, host) {
    var labels = {};
    var eps = [];
    var re = /<li\b([^>]*)>([\s\S]*?)<\/li>/gi;
    var m;
    while ((m = re.exec(String(body || '')))) {
      var open = '<li' + m[1] + '>';
      var file = attr(open, 'data-file');
      var id = attr(open, 'data-id');
      var text = stripTags(m[2]);
      if (file !== null) eps.push({ id: id || '', voice: attr(open, 'data-voice') || '', title: text, file: absUrl(file, host) });
      else if (id !== null) labels[id] = text;
    }
    var out = [];
    var i;
    for (i = 0; i < eps.length; i++) {
      var ep = eps[i];
      if (!ep.file || !/^https?:\/\/[^\/]+\.[a-z]{2,}\//i.test(ep.file)) continue;
      if (/трейлер|trailer/i.test(ep.title)) continue;
      var parts = ep.id ? ep.id.split('_') : [];
      var names = [];
      var player = '';
      var season = 0;
      var j;
      for (j = 1; j <= parts.length; j++) {
        var label = labels[parts.slice(0, j).join('_')];
        if (!label) continue;
        label = label.trim();
        if (/^плеєр\s+/i.test(label) || /^player\s+/i.test(label)) {
          player = label.replace(/^(плеєр|player)\s+/i, '').replace(/\s*\([^)]*\)\s*$/, '').trim();
          continue;
        }
        if (seasonOf(label) && !season) {
          season = seasonOf(label);
          continue;
        }
        /* «1-200 серія», «201–400» — лише сторінка списку, не окрема озвучка. */
        if (/^\d+\s*[-–]\s*\d+(\s*(сері[яї]?|епізод[иі]?|ep\.?))?$/i.test(label)) continue;
        if (/^(озвучування|озвучка|озвучення|озвучено)$/i.test(label)) continue;
        if (/^субтитри$/i.test(label)) label = 'Субтитри';
        if (names.indexOf(label) < 0) names.push(label);
      }
      if (ep.voice && names.indexOf(ep.voice) < 0) names.push(ep.voice);
      out.push({
        voice: names.join(' · '),
        player: player ? player.charAt(0) + player.slice(1).toLowerCase() : playerName(ep.file),
        season: season || seasonOf(ep.title) || 0,
        episode: episodeOf(ep.title),
        title: ep.title,
        file: ep.file
      });
    }
    return out;
  }

  /* UAFlix: окремі сторінки серій …/season-1-episode-2/ і сезонів …/sezon-2/ */
  function parseEpisodeLinks(html, host, pageUrl) {
    var base = pathOf(pageUrl).replace(/\/+$/, '');
    var episodes = [];
    var seasonPages = [];
    var seen = {};
    var re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    var m;
    while ((m = re.exec(String(html || '')))) {
      var href = attr('<a' + m[1] + '>', 'href');
      if (!href) continue;
      var url = absUrl(href, host);
      var path = pathOf(url);
      var ep = path.match(/season-(\d+)-episode-(\d+)\/?$/i);
      if (ep) {
        if (base && path.indexOf(base + '/') !== 0 && path.replace(/\/season-\d+-episode-\d+\/?$/i, '').replace(/\/sezon-\d+$/, '') !== base.replace(/\/sezon-\d+$/, '')) continue;
        if (seen[url]) continue;
        seen[url] = true;
        var inner = m[2];
        var label = stripTags((inner.match(/class=["'][^"']*vi-rate[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1] || '');
        var title = stripTags((inner.match(/class=["'][^"']*vi-title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1] || '');
        episodes.push({ season: Number(ep[1]), episode: Number(ep[2]), page: url, title: title, label: label });
        continue;
      }
      if (/\/(sezon|season)-\d+\/?$/i.test(path) && seasonPages.indexOf(url) < 0 && path.indexOf(base.replace(/\/(sezon|season)-\d+$/i, '')) === 0) seasonPages.push(url);
    }
    return { episodes: episodes, seasonPages: seasonPages };
  }

  function parseTitlePage(html, url, source, host) {
    html = String(html || '');
    var h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    var og = html.match(/<meta[^>]+property=["']og:title["'][^>]*>/i);
    var title = h1 ? cleanTitle(stripTags(h1[1])) : '';
    if (!title && og) title = cleanTitle(attr(og[0], 'content') || '');
    title = title.replace(/\s*\((?:19|20)\d{2}\)\s*$/, '');
    var names = pageNames(html);
    var original = '';
    var i;
    for (i = 0; i < names.length; i++) {
      if (/[a-z]{3}/i.test(names[i]) && !/[\u0400-\u04ff]/.test(names[i])) {
        original = names[i];
        break;
      }
    }
    var ogImg = html.match(/<meta[^>]+property=["']og:image["'][^>]*>/i);
    var poster = ogImg ? absUrl(attr(ogImg[0], 'content'), host) : '';
    var desc = html.match(/<meta[^>]+(?:property=["']og:description["']|name=["']description["'])[^>]*>/i);
    var genre = stripTags((html.match(/(Жанр|Тип|Категорія)\s*:?\s*(<[^>]*>\s*)*[^<]{0,60}/i) || [''])[0]);
    var head = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
    var type = typeOf('', url) || typeOf(genre + ' ' + stripTags(head), '') || (/"@type"\s*:\s*"TVSeries"/.test(html) ? 'serial' : /"@type"\s*:\s*"Movie"/.test(html) ? 'film' : '');
    var players = parsePlayersOnPage(html, host, source);
    if (/tabs_link-tr|class=["'][^"']*to_trailer|title=["']Трейлер/i.test(html)) players.trailer = true;
    var text = stripTags(html.replace(/<head[\s\S]*?<\/head>/i, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')).slice(0, 60000);
    return {
      url: url,
      title: title,
      original: original,
      names: names,
      year: parseYearFromPage(html) ? String(parseYearFromPage(html)) : '',
      poster: poster,
      description: desc ? decodeEntities(attr(desc[0], 'content') || '').slice(0, 500) : '',
      type: type,
      season: seasonOf(title) || 0,
      players: players,
      inline: /new\s+Playerjs|Playerjs\(/i.test(html) ? parsePlayerjs(html) : null,
      episodeLinks: parseEpisodeLinks(html, host, url),
      loginHash: (html.match(/dle_login_hash\s*=\s*['"]([^'"]+)['"]/) || [])[1] || '',
      loginWall: /пройдіть\s+авторизацію|змініть\s+країну|увійдіть,?\s+щоб\s+дивитис|доступн\w*\s+лише\s+(для\s+)?зареєстрован/i.test(text),
      soon: /скоро\s+(на\s+сайті|вийде)|очікуєм|th-soon|анонс/i.test(text.slice(0, 20000))
    };
  }

  function itemsFromFolders(folders, fallbackVoice, season, playerUrl) {
    var out = [];
    var i;
    for (i = 0; i < folders.length; i++) {
      var f = folders[i];
      var voiceParts = [];
      var s = 0;
      var j;
      for (j = 0; j < f.path.length; j++) {
        var part = f.path[j];
        if (seasonOf(part)) s = seasonOf(part);
        else if (part) voiceParts.push(part);
      }
      var stream = toStream(f.file, f.subtitle);
      if (!stream) continue;
      stream.player = playerName(playerUrl);
      stream.referer = originOf(playerUrl) + '/';
      out.push({
        voice: voiceParts.join(' · ') || fallbackVoice,
        genericVoice: !voiceParts.length,
        player: playerName(playerUrl),
        season: s || season || 0,
        episode: episodeOf(f.title),
        title: f.title,
        poster: f.poster || '',
        stream: stream,
        file: playerUrl
      });
    }
    return out;
  }

  /* Дерево для інтерфейсу: сезони → озвучки → серії → джерела (плеєри). */
  function buildTree(items, fallbackTitle) {
    var seasons = [];
    var sIndex = {};
    var i;
    for (i = 0; i < items.length; i++) {
      var it = items[i];
      var sk = String(it.season || 0);
      if (!sIndex[sk]) {
        sIndex[sk] = { season: it.season || 0, voices: [], vIndex: {} };
        seasons.push(sIndex[sk]);
      }
      var season = sIndex[sk];
      var vname = it.voice || 'Українська';
      if (!season.vIndex[vname]) {
        season.vIndex[vname] = { name: vname, players: [], episodes: [], eIndex: {} };
        season.voices.push(season.vIndex[vname]);
      }
      var voice = season.vIndex[vname];
      if (it.player && voice.players.indexOf(it.player) < 0) voice.players.push(it.player);
      var ek = it.episode ? 'e' + it.episode : 't' + (it.title || fallbackTitle || '');
      if (!voice.eIndex[ek]) {
        voice.eIndex[ek] = { episode: it.episode || 0, title: it.episode ? 'Серія ' + it.episode : (it.title || fallbackTitle || 'Відео'), poster: it.poster || '', sources: [] };
        voice.episodes.push(voice.eIndex[ek]);
      }
      voice.eIndex[ek].sources.push(it);
    }
    /* Сезон 0 (запасні iframe без сезону) — у кінець, якщо є справжні сезони. */
    seasons.sort(function (a, b) {
      var aa = a.season || 9999;
      var bb = b.season || 9999;
      return aa - bb;
    });
    for (i = 0; i < seasons.length; i++) {
      var v;
      for (v = 0; v < seasons[i].voices.length; v++) {
        var vo = seasons[i].voices[v];
        vo.episodes.sort(function (a, b) {
          return (a.episode || 1e6) - (b.episode || 1e6);
        });
        var e;
        for (e = 0; e < vo.episodes.length; e++) {
          vo.episodes[e].sources.sort(function (a, b) {
            return playerRank(a.player) - playerRank(b.player);
          });
        }
        delete vo.eIndex;
      }
      delete seasons[i].vIndex;
    }
    return seasons;
  }

  function fetchPlaylistAjax(ctx, page, html) {
    var pl = page.players.playlist;
    var url = ctx.host + '/engine/ajax/playlists.php?news_id=' + encodeURIComponent(pl.newsId) + '&xfield=' + encodeURIComponent(pl.xfield) + (page.loginHash ? '&user_hash=' + encodeURIComponent(page.loginHash) : '') + '&time=' + Date.now();
    return ctx.get(url, { referer: page.url, accept: 'application/json, text/javascript, */*', headers: { 'X-Requested-With': 'XMLHttpRequest' }, nocache: true }).then(function (text) {
      var data = null;
      try {
        data = JSON.parse(text);
      } catch (e) {
        return { body: text };
      }
      if (data && data.success === false) return { body: '', error: 'плейлист: ' + (data.message || 'відмова сайту') };
      return { body: data ? String(data.response || '') : '' };
    });
  }

  function loadDleTitle(ctx, url) {
    return ctx.get(url, { referer: ctx.host + '/' }).then(function (html) {
      var page = parseTitlePage(html, url, ctx.source, ctx.host);
      var items = [];
      var notes = [];
      var name = ctx.source.name;
      function finish() {
        var i;
        for (i = 0; i < items.length; i++) if (!items[i].season && page.season && (items[i].episode || page.type === 'serial')) items[i].season = page.season;
        /* Фільм з кількома варіантами (озвучки/плеєри): назва серії = назва фільму. */
        var serialLike = false;
        for (i = 0; i < items.length; i++) if (items[i].episode || items[i].season) serialLike = true;
        if (!serialLike) {
          for (i = 0; i < items.length; i++) {
            var vt = cleanTitle(String(items[i].title || '').trim()).replace(/^не\s+визначено$/i, 'Озвучка не вказана');
            var generic = !items[i].voice || items[i].voice === name || items[i].genericVoice;
            if (generic && vt && vt !== page.title && baseTitle(vt) !== baseTitle(page.title) && !/^(фільм|відео|плеєр\s*\d*)$/i.test(vt)) {
              items[i].voice = (items[i].voice && items[i].voice !== name && /^Плеєр \d/.test(items[i].voice) ? items[i].voice + ' · ' : '') + vt;
            }
            items[i].title = page.title;
            items[i].episode = 0;
          }
        }
        page.items = items;
        page.serial = serialLike || page.type === 'serial';
        page.tree = buildTree(items, page.title);
        page.notes = notes;
        if (!items.length) {
          var reason;
          var status = 404;
          if (page.loginWall) {
            reason = name + ': сайт показує лише трейлер — відео доступне з українського IP або після входу в акаунт';
            status = 451;
          } else if (page.players.trailer || page.soon || (ctx.source.geo && !notes.length)) {
            reason = name + ': на сторінці лише трейлер — відео ще не вийшло або сайт не показує його з цієї мережі (лише з українського IP)';
            status = 451;
          } else {
            reason = name + ': відео на сторінці не знайдено' + (notes.length ? ' (' + notes.join('; ') + ')' : '');
          }
          var err = error(reason, status);
          err.geo = status === 451;
          err.page = page;
          throw err;
        }
        return page;
      }
      function fromIframes() {
        var list = page.players.iframes.slice(0, 6);
        var n = 0;
        function next(i) {
          if (i >= list.length) return Promise.resolve();
          var src = ctx.rewrite ? ctx.rewrite(list[i]) : list[i];
          var kind = playerKind(src);
          n++;
          var label = list.length > 1 ? 'Плеєр ' + n + ' · ' + playerName(src) : playerName(src);
          if (kind === 'moon' || kind === 'fenix' || kind === 'direct') {
            items.push({ voice: label, player: playerName(src), season: page.season, episode: 0, title: page.title, file: src });
            return next(i + 1);
          }
          return ctx.get(src, { referer: page.url, player: true, headers: { 'User-Agent': BROWSER_UA } }).then(function (body) {
            var p = parsePlayerjs(body);
            if (p && p.folders && p.folders.length) {
              items = items.concat(itemsFromFolders(p.folders, label, page.season, src));
            } else if (p && p.file) {
              var st = toStream(p.file, p.subtitle);
              if (st) {
                st.player = playerName(src);
                st.referer = originOf(src) + '/';
                items.push({ voice: label, player: playerName(src), season: page.season, episode: 0, title: page.title, stream: st, file: src, poster: p.poster || '' });
              } else notes.push(playerName(src) + ': порожнє посилання');
            } else if (/Контент недоступний|Плеєр недоступний|File not found|Video not found/i.test(String(body).slice(0, 20000))) {
              notes.push(playerName(src) + ': контент недоступний');
            } else {
              items.push({ voice: label, player: playerName(src), season: page.season, episode: 0, title: page.title, file: src });
            }
          }, function (e) {
            notes.push(playerName(src) + ': ' + (e && e.message || 'помилка'));
            items.push({ voice: label, player: playerName(src), season: page.season, episode: 0, title: page.title, file: src });
          }).then(function () {
            return next(i + 1);
          });
        }
        return next(0);
      }
      function fromEpisodeLinks() {
        var found = page.episodeLinks;
        var eps = found.episodes.slice();
        var pages = found.seasonPages.slice(0, 20);
        function more(i) {
          if (i >= pages.length) return Promise.resolve();
          if (pages[i] === url) return more(i + 1);
          return ctx.get(pages[i], { referer: url }).then(function (h) {
            eps = eps.concat(parseEpisodeLinks(h, ctx.host, pages[i]).episodes);
          }, function () {}).then(function () {
            return more(i + 1);
          });
        }
        return more(0).then(function () {
          var seen = {};
          var i;
          for (i = 0; i < eps.length; i++) {
            if (seen[eps[i].page]) continue;
            seen[eps[i].page] = true;
            items.push({ voice: name, player: name, season: eps[i].season, episode: eps[i].episode, title: 'Серія ' + eps[i].episode + (eps[i].label ? ' · ' + eps[i].label : ''), page: eps[i].page });
          }
        });
      }
      var chain = Promise.resolve();
      if (page.players.playlist) {
        chain = fetchPlaylistAjax(ctx, page, html).then(function (got) {
          if (got.error) notes.push(got.error);
          items = items.concat(parsePlaylistHtml(got.body, ctx.host));
        }, function (e) {
          notes.push('плейлист: ' + (e && e.message || 'помилка'));
        });
      }
      return chain.then(function () {
        if (!items.length && page.episodeLinks.episodes.length) return fromEpisodeLinks();
      }).then(function () {
        if (!items.length && page.inline) {
          if (page.inline.folders) items = items.concat(itemsFromFolders(page.inline.folders, name, page.season, url));
          else if (page.inline.file) {
            var st = toStream(page.inline.file, page.inline.subtitle);
            if (st) items.push({ voice: name, player: name, season: page.season, episode: 0, title: page.title, stream: st, file: url });
          }
        }
        if (!items.length && page.players.iframes.length) return fromIframes();
      }).then(finish);
    });
  }

  /* Одне джерело серії → потік. item.stream уже готовий; item.file — iframe плеєра;
     item.page — окрема сторінка серії (UAFlix). */
  function resolveDleFile(ctx, item, selection) {
    if (item.stream && item.stream.url) {
      var s = {};
      var k;
      for (k in item.stream) if (item.stream.hasOwnProperty(k)) s[k] = item.stream[k];
      return Promise.resolve(s);
    }
    var sel = selection || { season: item.season, episode: item.episode, voice: item.voice };
    if (item.page) {
      return ctx.get(item.page, { referer: ctx.host + '/' }).then(function (html) {
        var players = parsePlayersOnPage(html, ctx.host, ctx.source);
        var inline = /new\s+Playerjs|Playerjs\(/i.test(html) ? playerStreamFromHtml(html, item.page, sel) : null;
        if (inline) return inline;
        if (!players.iframes.length) {
          var e = error(ctx.source.name + ': для цієї серії сайт показує лише трейлер — серії він відкриває з українського IP або після входу в акаунт', 451);
          e.geo = true;
          throw e;
        }
        return resolveFirst(players.iframes, 0, null, item.page, sel);
      });
    }
    if (!item.file) return Promise.reject(error('Порожнє посилання на відео', 404));
    return resolveVideo(ctx.rewrite ? ctx.rewrite(item.file) : item.file, { fetchText: ctx.fetchPlayer, referer: ctx.titleUrl || (ctx.host + '/'), selection: sel });

    function resolveFirst(list, i, lastExternal, referer, sel2) {
      if (i >= list.length || i >= 6) {
        if (lastExternal) return Promise.resolve(lastExternal);
        return Promise.reject(error('Не вдалося отримати відео', 404));
      }
      return resolveVideo(ctx.rewrite ? ctx.rewrite(list[i]) : list[i], { fetchText: ctx.fetchPlayer, referer: referer, selection: sel2 }).then(function (st) {
        if (st && st.url && !st.external) return st;
        return resolveFirst(list, i + 1, st && st.url ? st : lastExternal, referer, sel2);
      }, function () {
        return resolveFirst(list, i + 1, lastExternal, referer, sel2);
      });
    }
  }

  /* Серія з кількома джерелами (плеєрами): перше, що дало прямий потік. */
  function resolveEpisode(ctx, episode) {
    var list = episode.sources || [];
    function attempt(i, lastExternal, lastError) {
      if (i >= list.length) {
        if (lastExternal) return Promise.resolve(lastExternal);
        return Promise.reject(lastError || error('Не вдалося отримати відео', 404));
      }
      return resolveDleFile(ctx, list[i]).then(function (st) {
        if (st && st.url && !st.external) return st;
        return attempt(i + 1, st && st.url ? st : lastExternal, lastError);
      }, function (e) {
        debug('джерело', list[i].player, e && e.message);
        return attempt(i + 1, lastExternal, e);
      });
    }
    return attempt(0, null, null);
  }

  function isNetworkError(e) {
    var st = e && e.status;
    return !st || st === 408 || st === 502 || st === 503 || st === 504 || st === 520 || st === 521 || st === 522 || st === 523 || st === 524 || st === 525 || st === 526;
  }

  /* Клієнт DLE-джерела. opts: host (дзеркало з налаштувань), fetchText, cookie (рядок), jar. */
  function createDleClient(source, opts) {
    opts = opts || {};
    var base = trimSlash(opts.host || source.host);
    var hosts = [base];
    var i;
    for (i = 0; i < (source.mirrors || []).length; i++) if (hosts.indexOf(trimSlash(source.mirrors[i])) < 0) hosts.push(trimSlash(source.mirrors[i]));
    if (hosts.indexOf(trimSlash(source.host)) < 0) hosts.push(trimSlash(source.host));
    var fetchImpl = opts.fetchText || fetchText;
    var jar = opts.jar || createCookieJar();
    if (opts.cookie) jar.set(base, opts.cookie);
    var cache = createCache(CACHE_MAX, CACHE_TTL);
    var ctx = {
      source: source,
      host: base,
      hosts: hosts,
      jar: jar,
      rewrite: opts.rewrite || null,
      titleUrl: ''
    };

    function request(url, o) {
      o = o || {};
      var own = sameSite(url, source, ctx.host);
      var init = {
        method: o.method || 'GET',
        referer: o.referer || (ctx.host + '/'),
        origin: originOf(o.referer || ctx.host),
        accept: o.accept || 'text/html,application/xhtml+xml,*/*;q=0.8',
        timeout: opts.timeout || TIMEOUT,
        headers: { 'User-Agent': BROWSER_UA },
        withCredentials: own,
        player: !!o.player
      };
      if (own) init.jar = jar;
      if (o.body) init.body = o.body;
      var hk;
      if (o.headers) for (hk in o.headers) if (o.headers.hasOwnProperty(hk)) init.headers[hk] = o.headers[hk];
      return fetchImpl(url, init);
    }

    ctx.get = function (url, o) {
      o = o || {};
      if (o.nocache || o.method === 'POST') return request(url, o);
      var key = 'GET ' + url;
      var hit = cache.get(key);
      if (hit) return hit;
      var p = request(url, o);
      cache.set(key, p);
      p.then(function () {}, function () {
        if (cache.get(key) === p) cache.del(key);
      });
      return p;
    };
    ctx.fetchPlayer = function (url, o) {
      var merged = {};
      var k;
      for (k in (o || {})) if (o.hasOwnProperty(k)) merged[k] = o[k];
      merged.player = true;
      if (!merged.headers) merged.headers = {};
      merged.headers['User-Agent'] = BROWSER_UA;
      return fetchImpl(url, merged);
    };

    var searches = createCache(CACHE_MAX, CACHE_TTL);

    function searchOn(host, q) {
      return searchCatalog(source, host, q, function (url, o) {
        o.referer = host + '/';
        return request(url, o);
      });
    }

    /* Пошук з переходом на дзеркало, якщо основна адреса не відповідає. */
    function search(q) {
      var key = String(q || '').toLowerCase().trim();
      var hit = searches.get(key);
      if (hit) return hit;
      function tryHost(i, lastErr) {
        if (i >= hosts.length) return Promise.reject(lastErr || error(source.name + ' недоступний', 0));
        var h = hosts[i];
        if (i > 0 && h === hosts[0]) return tryHost(i + 1, lastErr);
        return searchOn(h, q).then(function (list) {
          if (h !== ctx.host) {
            debug(source.name, 'перейшов на дзеркало', h);
            ctx.host = h;
            hosts = [h].concat(hosts.filter(function (x) {
              return x !== h;
            }));
          }
          return list;
        }, function (e) {
          if (!isNetworkError(e)) throw e;
          return tryHost(i + 1, e);
        });
      }
      var p = tryHost(0, null);
      searches.set(key, p);
      p.then(function () {}, function () {
        if (searches.get(key) === p) searches.del(key);
      });
      return p;
    }

    /* Пошук за кількома назвами картки + рік/тип, нормалізація й відсів нерелевантного. */
    function searchAllDle(queries, info) {
      info = info || {};
      var variants = titleVariants(queries);
      var titles = variants.match;
      if (!titles.length) return Promise.resolve([]);
      var found = {};
      var order = [];
      var lastError = null;
      var list = variants.search;
      function step(i) {
        if (i >= list.length) return Promise.resolve();
        var y = Number(info.year) || 0;
        var k;
        for (k in found) {
          if (found.hasOwnProperty(k) && found[k].score >= 100 && (!y || !found[k].year || Math.abs(Number(found[k].year) - y) <= 1)) return Promise.resolve();
        }
        return search(list[i]).then(function (rows) {
          var r;
          for (r = 0; r < rows.length; r++) {
            if (!found[rows[r].id]) {
              found[rows[r].id] = rows[r];
              found[rows[r].id].score = scoreDle(rows[r], titles);
              order.push(rows[r].id);
            }
          }
        }, function (e) {
          lastError = e;
        }).then(function () {
          return step(i + 1);
        });
      }
      return step(0).then(function () {
        var all = [];
        var j;
        for (j = 0; j < order.length; j++) all.push(found[order[j]]);
        if (!all.length) {
          if (lastError) throw lastError;
          return [];
        }
        var exact = false;
        for (j = 0; j < all.length; j++) if (all[j].score >= 100) exact = true;
        if (exact) return rankDle(all, titles, info);
        /* Немає точного збігу: доберемо оригінальні назви й рік зі сторінок кандидатів. */
        var cand = all.slice().sort(function (a, b) {
          return b.score - a.score;
        }).slice(0, 5);
        return Promise.all(cand.map(function (c) {
          return ctx.get(c.url, {}).then(function (html) {
            var names = pageNames(html);
            c.names = names;
            if (!c.original) {
              var n;
              for (n = 0; n < names.length; n++) if (/[a-z]{3}/i.test(names[n]) && !/[\u0400-\u04ff]/.test(names[n])) {
                c.original = names[n];
                break;
              }
            }
            var yy = parseYearFromPage(html);
            if (yy) c.year = String(yy);
            if (!c.type) c.type = parseTitlePage(html, c.url, source, ctx.host).type;
          }, function () {});
        })).then(function () {
          return rankDle(all, titles, info);
        });
      });
    }

    function title(url) {
      ctx.titleUrl = url;
      return loadDleTitle(ctx, url);
    }

    function play(episode, titleUrl) {
      if (titleUrl) ctx.titleUrl = titleUrl;
      return resolveEpisode(ctx, episode);
    }

    return {
      source: source,
      ctx: ctx,
      host: function () {
        return ctx.host;
      },
      search: search,
      searchAll: searchAllDle,
      title: title,
      play: play,
      resolveItem: function (item, titleUrl) {
        if (titleUrl) ctx.titleUrl = titleUrl;
        return resolveDleFile(ctx, item);
      }
    };
  }

  var api = {
    version: VERSION,
    SOURCES: SOURCES,
    fetchText: fetchText,
    createClient: createClient,
    searchAll: searchAll,
    rankResults: rankResults,
    resolveVideo: resolveVideo,
    decodeMoonPage: decodeMoonPage,
    jsInflate: jsInflate,
    posterUrl: posterUrl,
    movieQueries: movieQueries,
    mergeQueries: mergeQueries,
    movieYear: movieYear,
    playerKind: playerKind,
    playerName: playerName,
    isRussian: isRussian,
    movieSerial: movieSerial,
    sourceConfig: sourceConfig,
    createCookieJar: createCookieJar,
    createDleClient: createDleClient,
    searchCatalog: searchCatalog,
    parseCards: parseCards,
    rankDle: rankDle,
    scoreDle: scoreDle,
    titleVariants: titleVariants,
    loadDleTitle: loadDleTitle,
    parsePlaylistHtml: parsePlaylistHtml,
    buildTree: buildTree,
    resolveDleFile: resolveDleFile,
    resolveEpisode: resolveEpisode,
    resolvePlayerjs: resolvePlayerjs,
    parsePlayerjs: parsePlayerjs,
    decodePlayerjs: decodePlayerjs,
    setInflateMode: function (mode) {
      inflateMode = mode || 'auto';
    }
  };

  if (isNode()) module.exports = api;

  var ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
  /* Кнопка на картці — як штатна view--online: іконка currentColor + підпис. */
  var BUTTON_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><rect x="1.5" y="3.5" width="21" height="17" rx="4" stroke="currentColor" stroke-width="2.2"/><path d="M9.5 8.2v7.6l6.3-3.8z" fill="currentColor"/></svg>';
  /* Шаблони з тими ж класами, що й у штатного online_prestige, але під власними іменами,
     щоб не перезаписати шаблони інших плагінів. */
  var TPL = {
    uas_prestige_full: '<div class="online-prestige online-prestige--full selector">' +
      '<div class="online-prestige__img"><img alt=""><div class="online-prestige__loader"></div></div>' +
      '<div class="online-prestige__body">' +
      '<div class="online-prestige__head"><div class="online-prestige__title">{title}</div><div class="online-prestige__time">{time}</div></div>' +
      '<div class="online-prestige__timeline"></div>' +
      '<div class="online-prestige__footer"><div class="online-prestige__info">{info}</div><div class="online-prestige__quality">{quality}</div></div>' +
      '</div></div>',
    uas_prestige_watched: '<div class="online-prestige online-prestige-watched selector">' +
      '<div class="online-prestige-watched__icon"><svg width="21" height="21" viewBox="0 0 21 21" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="10.5" cy="10.5" r="9" stroke="currentColor" stroke-width="3"/><path d="M14.8477 10.5628L8.20312 14.399L8.20313 6.72656L14.8477 10.5628Z" fill="currentColor"/></svg></div>' +
      '<div class="online-prestige-watched__body"></div></div>',
    uas_prestige_rate: '<div class="online-prestige-rate"><svg width="17" height="16" viewBox="0 0 17 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8.39409 0.192139L10.99 5.30994L16.7882 6.20387L12.5475 10.4277L13.5819 15.9311L8.39409 13.2425L3.20626 15.9311L4.24065 10.4277L0 6.20387L5.79819 5.30994L8.39409 0.192139Z" fill="#fff"></path></svg><span>{rate}</span></div>',
    uas_prestige_empty: '<div class="online-empty">' +
      '<div class="online-empty__title">{title}</div>' +
      '<div class="online-empty__time">{text}</div>' +
      '<div class="online-empty__buttons"></div>' +
      '<div class="online-empty__templates">' +
      '<div class="online-empty-template"><div class="online-empty-template__ico"></div><div class="online-empty-template__body"></div></div>' +
      '<div class="online-empty-template"><div class="online-empty-template__ico"></div><div class="online-empty-template__body"></div></div>' +
      '<div class="online-empty-template"><div class="online-empty-template__ico"></div><div class="online-empty-template__body"></div></div>' +
      '</div></div>'
  };
  /* Стилі карток online-prestige (як у штатному плагіні), обмежені контейнером .uas_online,
     щоб не впливати на інші плагіни. «&» замінюється на .uas_online. */
  var FLEX = 'display:-webkit-box;display:-webkit-flex;display:-ms-flexbox;display:flex;';
  var CENTER = '-webkit-box-align:center;-webkit-align-items:center;-ms-flex-align:center;align-items:center;';
  var CSS = ('<style id="uas_style">' +
    '& .online-prestige{position:relative;border-radius:.3em;background-color:rgba(0,0,0,.3);' + FLEX + 'will-change:transform}' +
    '& .online-prestige__body{padding:1.2em;line-height:1.3;-webkit-box-flex:1;-webkit-flex-grow:1;flex-grow:1;position:relative;min-width:0}' +
    '& .online-prestige__img{position:relative;width:13em;-webkit-flex-shrink:0;flex-shrink:0;min-height:8.2em;border-radius:.3em;background-color:rgba(255,255,255,.04)}' +
    '& .online-prestige__img>img{position:absolute;top:0;left:0;width:100%;height:100%;-o-object-fit:cover;object-fit:cover;border-radius:.3em;opacity:0;-webkit-transition:opacity .3s;transition:opacity .3s}' +
    '& .online-prestige__img--loaded>img{opacity:1}' +
    '& .online-prestige__viewed{position:absolute;top:1em;left:1em;background:rgba(0,0,0,.45);border-radius:100%;padding:.25em;font-size:.76em}' +
    '& .online-prestige__viewed>svg{width:1.5em!important;height:1.5em!important}' +
    '& .online-prestige__episode-number{position:absolute;top:0;left:0;right:0;bottom:0;' + FLEX + CENTER + '-webkit-box-pack:center;-webkit-justify-content:center;justify-content:center;font-size:2em;text-shadow:0 0 .4em rgba(0,0,0,.6)}' +
    '& .online-prestige__loader{position:absolute;top:50%;left:50%;width:2em;height:2em;margin-left:-1em;margin-top:-1em;background:url(./img/loader.svg) no-repeat center center;background-size:contain}' +
    '& .online-prestige__head,& .online-prestige__footer{' + FLEX + CENTER + '-webkit-box-pack:justify;-webkit-justify-content:space-between;justify-content:space-between}' +
    '& .online-prestige__timeline{margin:.8em 0}' +
    '& .online-prestige__timeline>.time-line{display:block!important}' +
    '& .online-prestige__title{font-size:1.7em;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical}' +
    '& .online-prestige__time{padding-left:2em;white-space:nowrap}' +
    '& .online-prestige__info{' + FLEX + CENTER + 'min-width:0}' +
    '& .online-prestige__info>*{overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical}' +
    '& .online-prestige__quality{padding-left:1em;white-space:nowrap}' +
    '& .online-prestige .online-prestige-split{font-size:.8em;margin:0 1em;-webkit-flex-shrink:0;flex-shrink:0}' +
    '& .online-prestige.focus::after{content:"";position:absolute;top:-.6em;left:-.6em;right:-.6em;bottom:-.6em;border-radius:.7em;border:solid .3em #fff;z-index:-1;pointer-events:none}' +
    '& .online-prestige+.online-prestige{margin-top:1.5em}' +
    '& .online-prestige-watched{padding:1em}' +
    '& .online-prestige-watched__icon>svg{width:1.5em;height:1.5em}' +
    '& .online-prestige-watched__body{padding-left:1em;padding-top:.1em;' + FLEX + '-webkit-flex-wrap:wrap;flex-wrap:wrap}' +
    '& .online-prestige-watched__body>span+span::before{content:" ● ";vertical-align:top;display:inline-block;margin:0 .5em}' +
    '& .online-prestige-rate{display:-webkit-inline-box;display:-webkit-inline-flex;display:inline-flex;' + CENTER + '}' +
    '& .online-prestige-rate>svg{width:1.3em!important;height:1.3em!important}' +
    '& .online-prestige-rate>span{font-weight:600;font-size:1.1em;padding-left:.7em}' +
    '& .online-empty{line-height:1.4}' +
    '& .online-empty__title{font-size:1.8em;margin-bottom:.3em}' +
    '& .online-empty__time{font-size:1.2em;font-weight:300;margin-bottom:1.6em}' +
    '& .online-empty__buttons{' + FLEX + '-webkit-flex-wrap:wrap;flex-wrap:wrap}' +
    '& .online-empty__button{background:rgba(0,0,0,.3);font-size:1.2em;padding:.5em 1.2em;border-radius:.2em;margin:0 1em 2.4em 0}' +
    '& .online-empty__button.focus{background:#fff;color:#000}' +
    '& .online-empty__templates .online-empty-template:nth-child(2){opacity:.5}' +
    '& .online-empty__templates .online-empty-template:nth-child(3){opacity:.2}' +
    '& .online-empty-template{background-color:rgba(255,255,255,.3);padding:1em;' + FLEX + CENTER + 'border-radius:.3em}' +
    '& .online-empty-template>*{background:rgba(0,0,0,.3);border-radius:.3em}' +
    '& .online-empty-template__ico{width:4em;height:4em;margin-right:2.4em}' +
    '& .online-empty-template__body{height:1.7em;width:70%}' +
    '& .online-empty-template+.online-empty-template{margin-top:1em}' +
    '& .uas_ready__badge{display:inline-block;margin-left:.6em;padding:.1em .5em;border-radius:.3em;background:rgba(255,255,255,.18);font-size:.85em}' +
    '@media screen and (max-width:480px){& .online-prestige__body{padding:.8em 1.2em}& .online-prestige__img{width:7em;min-height:6em}& .online-prestige__title{font-size:1.4em}}' +
    '</style>').replace(/&/g, '.uas_online');

  function install() {
    if (!root || !root.Lampa || root.Lampa.ua_sources_booted) return;
    if (typeof root.$ === 'undefined' && typeof $ === 'undefined') return;
    var $jq = typeof $ !== 'undefined' ? $ : root.$;
    var Lampa = root.Lampa;
    root.Lampa.ua_sources_booted = true;

    function setting(key, fallback) {
      try {
        var v = Lampa.Storage.get(key, fallback);
        return v === undefined || v === null || v === '' ? fallback : v;
      } catch (e) {
        return fallback;
      }
    }

    function enabled(id) {
      var v = setting('uas_src_' + id, true);
      return v !== false && v !== 'false' && v !== 0 && v !== '0';
    }

    function hostFor(id, fallback) {
      var custom = String(setting('uas_host_' + id, '') || '').trim();
      return trimSlash(custom || fallback);
    }

    function noty(text) {
      try {
        if (Lampa.Noty && Lampa.Noty.show) Lampa.Noty.show(String(text));
      } catch (e) {}
      debug(text);
    }

    /* Вбудований проксі потрібен на всіх платформах, і на Android теж: він знімає CORS
       (iOS, браузер, Tizen/webOS) і дає український/болгарський IP, без якого UAKino,
       Eneyida й Ashdi не віддають плеєр. Порожнє налаштування — вбудований проксі,
       off або «-» — напряму, своя адреса — applyProxy. */
    var DEFAULT_PROXY = 'https://lampa-ua-proxy.treamz.me/';

    function builtinProxy() {
      var p = String(setting('uas_proxy', '') || '').trim();
      if (p === 'off' || p === '-') return false;
      return !p;
    }

    /* Запит через вбудований проксі: заголовки, які браузер не дає ставити, ідуть як X-*. */
    function proxyFetch(url, options) {
      var target = DEFAULT_PROXY + '?url=' + encodeURIComponent(url);
      var headers = {
        'X-Referer': options.referer || (originOf(url) + '/'),
        'Accept': options.accept || '*/*'
      };
      if (options.origin) headers['X-Origin'] = options.origin;
      if (options.headers) {
        var hk;
        for (hk in options.headers) {
          if (!options.headers.hasOwnProperty(hk)) continue;
          if (/^referer$/i.test(hk)) headers['X-Referer'] = options.headers[hk];
          else if (/^origin$/i.test(hk)) headers['X-Origin'] = options.headers[hk];
          else if (/^(content-type|x-requested-with|accept)$/i.test(hk)) headers[hk] = options.headers[hk];
        }
      }
      if (options.body && !headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json';
      var cookie = [options.cookie || '', options.jar ? options.jar.header(url) : ''].filter(Boolean).join('; ');
      if (cookie) headers['X-Cookie'] = cookie;
      return new Promise(function (resolve, reject) {
        var xhr = new XMLHttpRequest();
        var finished = false;
        var timer = setTimeout(function () {
          if (finished) return;
          finished = true;
          try { xhr.abort(); } catch (e) {}
          reject(error('Час очікування вичерпано', 408));
        }, options.timeout || TIMEOUT);
        xhr.open(options.body ? 'POST' : (options.method || 'GET'), target, true);
        var h;
        for (h in headers) if (headers.hasOwnProperty(h)) {
          try { xhr.setRequestHeader(h, headers[h]); } catch (e) {}
        }
        xhr.onload = function () {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          try {
            var sc = xhr.getResponseHeader('X-Set-Cookie');
            if (sc && options.jar) options.jar.set(url, sc);
          } catch (e) {}
          if (xhr.status >= 200 && xhr.status < 400) resolve(xhr.responseText);
          else reject(error(hostOf(url) + ': HTTP ' + xhr.status, xhr.status));
        };
        xhr.onerror = function () {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          reject(error('Немає з\'єднання з проксі', 0));
        };
        xhr.send(options.body || null);
      });
    }

    function applyProxy(url) {
      var p = String(setting('uas_proxy', '') || '').trim();
      if (!p || p === 'off' || p === '-') return url;
      if (p.indexOf('{url}') >= 0) return p.replace('{url}', encodeURIComponent(url));
      return trimSlash(p) + (p.indexOf('?') >= 0 ? '&url=' : '?url=') + encodeURIComponent(url);
    }

    function lampaFetchText(url, options) {
      options = options || {};
      serverStats.localFetches++;
      if (builtinProxy() && typeof XMLHttpRequest !== 'undefined') {
        return proxyFetch(url, options);
      }
      var target = applyProxy(url);
      if (!Lampa.Reguest) return fetchText(target, options);
      return new Promise(function (resolve, reject) {
        var methods = [];
        try {
          var probe = new Lampa.Reguest();
          if (typeof probe['native'] === 'function') methods.push('native');
          if (typeof probe.silent === 'function') methods.push('silent');
        } catch (e) {}
        methods.push('fetch');
        var errors = [];
        var lastStatus = 0;
        function attempt(i) {
          if (i >= methods.length) {
            reject(error(errors.join('; ') || 'Немає з\'єднання', lastStatus));
            return;
          }
          if (methods[i] === 'fetch') {
            fetchText(target, options).then(resolve, function (err) {
              errors.push(err && err.message || 'fetch');
              lastStatus = err && err.status || lastStatus;
              attempt(i + 1);
            });
            return;
          }
          var net = new Lampa.Reguest();
          net.timeout(options.timeout || TIMEOUT);
          var headers = {
            'User-Agent': UA,
            'Accept': options.accept || '*/*',
            'Referer': options.referer || (originOf(url) + '/'),
            'Origin': options.origin || originOf(url) || ANIMEON,
            'Accept-Language': 'uk-UA,uk;q=0.9,en;q=0.8'
          };
          if (options.headers) {
            var hk;
            for (hk in options.headers) if (options.headers.hasOwnProperty(hk)) headers[hk] = options.headers[hk];
          }
          if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
          /* Cookie: нативний запит Android передає заголовок як є (cookie з налаштувань
             і з cookie-jar); у WebView заголовок Cookie заборонений, тому там
             withCredentials — браузер сам додасть cookie сайту, якщо вони є. */
          var cookie = [options.cookie || '', options.jar ? options.jar.header(url) : ''].filter(Boolean).join('; ');
          if (cookie) headers.Cookie = cookie;
          var params = {
            dataType: 'text',
            headers: methods[i] === 'native' ? headers : {}
          };
          if (methods[i] !== 'native' && options.withCredentials) {
            params.withCredentials = true;
            params.xhrFields = { withCredentials: true };
          }
          net[methods[i]](target, function (text) {
            resolve(typeof text === 'string' ? text : JSON.stringify(text));
          }, function (a) {
            errors.push((methods[i] === 'native' ? 'застосунок' : 'WebView') + (a && a.status ? ' HTTP ' + a.status : ''));
            lastStatus = a && a.status || lastStatus;
            attempt(i + 1);
          }, options.body || false, params);
        }
        attempt(0);
      });
    }

    var clients = {};
    function client() {
      var host = hostFor('animeon', ANIMEON);
      if (!clients[host]) clients[host] = createClient({ host: host, fetchText: lampaFetchText });
      return clients[host];
    }

    /* Один клієнт на джерело + дзеркало + cookie: зміна в налаштуваннях створює новий. */
    var dleClients = {};
    function dleClient(source) {
      var host = hostFor(source.id, source.host);
      var cookie = String(setting('uas_cookie_' + source.id, '') || '').trim();
      var key = source.id + '|' + host + '|' + cookie;
      if (!dleClients[key]) {
        dleClients[key] = createDleClient(source, {
          host: host,
          fetchText: lampaFetchText,
          cookie: cookie,
          rewrite: rewritePlayer
        });
      }
      return dleClients[key];
    }

    /* ---------- Спільні для обох шарів даних: порядок плеєрів і локальний резолв AnimeON ---------- */

    /* Порядок платформи (playerRank), обраний плеєр — першим; стабільно для однакових. */
    function orderPlayers(list, pref, nameOf) {
      var decorated = list.map(function (x, i) {
        return { x: x, i: i, r: pref && nameOf(x) === pref ? 0 : playerRank(nameOf(x)) };
      });
      decorated.sort(function (a, b) {
        return a.r - b.r || a.i - b.i;
      });
      return decorated.map(function (d) {
        return d.x;
      });
    }

    function playerNameOf(p) {
      return p.name;
    }

    function sourcePlayerOf(src) {
      return src.player;
    }

    function findEpisodeId(page, number) {
      var i;
      var list = page && page.episodes ? page.episodes : [];
      for (i = 0; i < list.length; i++) if (Number(list[i].episode) === Number(number)) return list[i].id;
      return 0;
    }

    /* film: у фільмів Ashdi/Moon єдина «серія» має номер 0 (у Fenix — 1), тож список береться
       з fromStart і береться єдиний запис, хоч би який у нього номер. */
    function episodeIdFor(item, voice, player, number, knownId, film) {
      if (knownId && player === voice._listPlayer) return Promise.resolve(knownId);
      if (film) {
        return client().episodes(item.id, player.id, voice.id, 0, 100, true).then(function (page) {
          var list = page && page.episodes ? page.episodes : [];
          return list.length === 1 ? list[0].id : findEpisodeId(page, number);
        });
      }
      var skip = Math.floor((Number(number) - 1) / 100) * 100;
      if (skip < 0) skip = 0;
      return client().episodes(item.id, player.id, voice.id, skip, 100).then(function (page) {
        return findEpisodeId(page, number);
      });
    }

    /* Потік серії AnimeON: обраний плеєр, далі решта в порядку платформи
       (браузер/iOS: Moon → Ashdi → Fenix, Android: Ashdi → Moon → Fenix); перший прямий потік. */
    function resolveAnimeonLocal(item, voice, listPlayer, ep, pref) {
      voice._listPlayer = listPlayer;
      var order = orderPlayers(voice.players, pref, playerNameOf);
      function step(playerIndex, lastExternal) {
        if (playerIndex >= order.length) {
          if (lastExternal) return Promise.resolve(lastExternal);
          return Promise.reject(error('Не вдалося отримати відео', 404));
        }
        var player = order[playerIndex];
        var known = player.id === listPlayer.id ? ep.id : 0;
        return episodeIdFor(item, voice, player, ep.episode, known, !!ep.film).then(function (epId) {
          if (!epId) return step(playerIndex + 1, lastExternal);
          return client().episodeLink(epId).then(function (link) {
            var videoUrl = rewritePlayer(link.videoUrl);
            return resolveVideo(videoUrl, {
              fetchText: lampaFetchText,
              selection: link.selection,
              referer: client().host + '/'
            });
          }).then(function (stream) {
            if (stream) stream.via = player.name;
            if (stream && stream.url && !stream.external) return stream;
            return step(playerIndex + 1, stream && stream.url ? stream : lastExternal);
          }, function (err) {
            debug('плеєр', player.name, err && err.message);
            return step(playerIndex + 1, lastExternal);
          });
        }, function () {
          return step(playerIndex + 1, lastExternal);
        });
      }
      return step(0, null);
    }

    /* ================= Шар даних: сервер (VPS) або локально =================
       Сервер (stremio/server.js, той самий контейнер, що й аддон Stremio) сам ходить на сайти
       й віддає JSON у тій самій формі, що й рушій: результати пошуку, озвучки й серії AnimeON,
       сторінку DLE з деревом, готовий потік. Замість 5–15 запитів через проксі — 1–2.
       «Авто»: сервер, а при помилці чи таймауті — локально, і кілька хвилин сервер не чіпаємо.
       Свої дзеркала й cookie в налаштуваннях сервер не знає — такі джерела завжди локальні. */
    var DEFAULT_SERVER = 'https://ua-stremio.treamz.me';
    var SERVER_TIMEOUT = 6000;
    var SERVER_SEARCH_TIMEOUT = 12000;
    /* Потік сервер резолвить до 8 с (Fenix буває 5–7 с), тому чекаємо трохи довше. */
    var SERVER_STREAM_TIMEOUT = 10000;
    var SERVER_RETRY = 5 * 60 * 1000;
    var serverDownUntil = 0;
    var serverStats = { calls: 0, fallbacks: 0, localFetches: 0 };

    function serverEnabled() {
      var v = String(setting('uas_server', 'auto'));
      return v !== 'off' && v !== 'false';
    }

    function serverBase() {
      return trimSlash(String(setting('uas_server_url', '') || '').trim() || DEFAULT_SERVER);
    }

    function serverReady(src) {
      if (!serverEnabled() || Date.now() < serverDownUntil) return false;
      if (hostFor('ashdi', '') || hostFor('moon', '') || hostFor('fenix', '')) return false;
      if (src && (String(setting('uas_host_' + src.id, '') || '').trim() || String(setting('uas_cookie_' + src.id, '') || '').trim())) return false;
      return true;
    }

    function serverDown(err) {
      serverDownUntil = Date.now() + SERVER_RETRY;
      serverStats.fallbacks++;
      debug('сервер недоступний, далі локально', err && err.message);
    }

    /* Для діагностики й scripts/test-ui.js. */
    root.Lampa.ua_sources_server = {
      stats: serverStats,
      state: function () {
        return { enabled: serverEnabled(), base: serverBase(), downUntil: serverDownUntil };
      },
      reset: function () {
        serverDownUntil = 0;
      }
    };

    /* Помилка самого сервера (мережа, таймаут, не 200, не JSON) — привід піти локально. */
    function infraError(message) {
      var e = error(message, 0);
      e.infra = true;
      return e;
    }

    function apiGet(path, params, timeout) {
      var qs = [];
      var k;
      for (k in params) {
        if (params.hasOwnProperty(k) && params[k] !== undefined && params[k] !== null && params[k] !== '') qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
      }
      var url = serverBase() + '/api/v1/' + path + (qs.length ? '?' + qs.join('&') : '');
      var ms = timeout || SERVER_TIMEOUT;
      serverStats.calls++;
      var transport;
      if (typeof XMLHttpRequest !== 'undefined') {
        transport = new Promise(function (resolve, reject) {
          var xhr = new XMLHttpRequest();
          var finished = false;
          var timer = setTimeout(function () {
            if (finished) return;
            finished = true;
            try { xhr.abort(); } catch (e) {}
            reject(infraError('Сервер не відповів за ' + Math.round(ms / 1000) + ' с'));
          }, ms);
          xhr.open('GET', url, true);
          xhr.onload = function () {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            if (xhr.status === 200) resolve(xhr.responseText);
            else reject(infraError('Сервер: HTTP ' + xhr.status));
          };
          xhr.onerror = function () {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            reject(infraError('Немає з\'єднання з сервером'));
          };
          xhr.send(null);
        });
      } else {
        transport = fetchText(url, { timeout: ms, accept: 'application/json' }).then(null, function (e) {
          throw infraError('Сервер: ' + (e && e.message || 'помилка'));
        });
      }
      return transport.then(function (text) {
        var data;
        try {
          data = JSON.parse(text);
        } catch (e) {
          throw infraError('Сервер віддав не JSON');
        }
        if (!data || typeof data !== 'object') throw infraError('Порожня відповідь сервера');
        if (!data.ok) {
          var info = data.error || {};
          var er = error(info.message || 'Помилка сервера', info.status || 502);
          er.geo = !!info.geo;
          /* Сервер живий, але не встиг (408): цей запит робимо локально, сервер не відкладаємо. */
          er.slow = info.status === 408;
          throw er;
        }
        return data;
      });
    }

    function unpackSearch(r) {
      if (!r) return [];
      if (r.error) {
        var e = error(r.error.message, r.error.status);
        e.geo = !!r.error.geo;
        throw e;
      }
      if (r.pending) {
        var p = error('Сервер не встиг знайти', 408);
        p.slow = true;
        throw p;
      }
      return r.list || [];
    }

    /* q: { movie, queries, year, serial, manual }. Назви з TMDB сервер добирає сам. */
    function serverSearch(list, q) {
      var m = q.movie || {};
      var params = { sources: list.map(function (s) { return s.id; }).join(',') };
      if (q.manual) {
        params.manual = 1;
        params.q = q.queries[0] || '';
      } else {
        params.title = m.title || m.name || q.queries[0] || '';
        params.original = m.original_title || m.original_name || '';
        params.year = q.year || '';
        if (q.serial === true) params.serial = 1;
        else if (q.serial === false) params.serial = 0;
        if (typeof m.id === 'number' && (!m.source || m.source === 'tmdb' || m.source === 'cub')) {
          params.tmdb = m.id;
          params.kind = movieSerial(m) ? 'tv' : 'movie';
        }
      }
      return apiGet('search', params, SERVER_SEARCH_TIMEOUT);
    }

    /* Обидва шари мають однакові методи; UI викликає їх через backend (нижче). */
    var localBackend = {
      search: function (src, q) {
        if (src.engine === 'dle') return dleClient(src).searchAll(q.queries, { year: q.year, serial: q.manual ? undefined : q.serial, manual: q.manual });
        return searchAll(client(), q.queries, q.year);
      },
      translations: function (item) {
        return client().translations(item.id);
      },
      episodes: function (item, player, voice, skip, take, fromStart) {
        return client().episodes(item.id, player.id, voice.id, skip, take, fromStart);
      },
      dleTitle: function (src, url) {
        return dleClient(src).title(url);
      },
      animeonStream: function (item, voice, listPlayer, ep, pref) {
        return resolveAnimeonLocal(item, voice, listPlayer, ep, pref);
      },
      /* ep — серія з джерелами вже в порядку обраного плеєра (orderedEpisode). */
      dleStream: function (src, page, ep) {
        return dleClient(src).play(ep, page.url);
      }
    };

    var serverBackend = {
      search: function (src, q) {
        return serverSearch([src], q).then(function (d) {
          return unpackSearch(d.results && d.results[src.id]);
        });
      },
      searchMany: serverSearch,
      translations: function (item) {
        return apiGet('animeon/translations', { id: item.id }).then(function (d) {
          return d.voices || [];
        });
      },
      episodes: function (item, player, voice, skip, take, fromStart) {
        return apiGet('animeon/episodes', { id: item.id, player: player.id, translation: voice.id, skip: skip || 0, take: take || 100, fromStart: fromStart ? 1 : '' }).then(function (d) {
          return d.page;
        });
      },
      dleTitle: function (src, url) {
        return apiGet('dle/title', { source: src.id, url: url }).then(function (d) {
          return d.page;
        });
      },
      animeonStream: function (item, voice, listPlayer, ep, pref) {
        return apiGet('stream', {
          source: 'animeon',
          id: item.id,
          translation: voice.id,
          episode: ep.episode || 1,
          epid: ep.id || '',
          list: listPlayer ? listPlayer.id : '',
          film: ep.film ? 1 : '',
          pref: pref || '',
          platform: isAndroid() ? 'android' : 'browser'
        }, SERVER_STREAM_TIMEOUT).then(function (d) {
          return d.stream;
        });
      },
      dleStream: function (src, page, ep) {
        var items = (ep.sources || []).slice(0, 8).map(function (it) {
          var o = { season: it.season || 0, episode: it.episode || 0, voice: it.voice || '', player: it.player || '' };
          if (it.file) o.file = it.file;
          if (it.page) o.page = it.page;
          if (it.stream && it.stream.url) o.stream = it.stream;
          return o;
        });
        return apiGet('stream', { source: src.id, title: page.url, items: JSON.stringify(items) }, SERVER_STREAM_TIMEOUT).then(function (d) {
          return d.stream;
        });
      }
    };

    /* Сервер, якщо можна; падіння сервера — цей виклик і наступні кілька хвилин локально. */
    function withServer(src, remote, local) {
      if (!serverReady(src)) return local();
      return remote().then(null, function (err) {
        if (err && err.infra) {
          serverDown(err);
          return local();
        }
        if (err && err.slow) return local();
        throw err;
      });
    }

    var backend = {
      translations: function (item) {
        return withServer(sourceById('animeon'), function () {
          return serverBackend.translations(item);
        }, function () {
          return localBackend.translations(item);
        });
      },
      episodes: function (item, player, voice, skip, take, fromStart) {
        return withServer(sourceById('animeon'), function () {
          return serverBackend.episodes(item, player, voice, skip, take, fromStart);
        }, function () {
          return localBackend.episodes(item, player, voice, skip, take, fromStart);
        });
      },
      dleTitle: function (src, url) {
        return withServer(src, function () {
          return serverBackend.dleTitle(src, url);
        }, function () {
          return localBackend.dleTitle(src, url);
        });
      },
      animeonStream: function (item, voice, listPlayer, ep, pref) {
        return withServer(sourceById('animeon'), function () {
          return serverBackend.animeonStream(item, voice, listPlayer, ep, pref);
        }, function () {
          return localBackend.animeonStream(item, voice, listPlayer, ep, pref);
        });
      },
      dleStream: function (src, page, ep) {
        /* Потік уже в дереві сторінки (папки PlayerJS) — без мережі, як і локально. */
        var first = (ep.sources || [])[0];
        if (first && first.stream && first.stream.url) return localBackend.dleStream(src, page, ep);
        return withServer(src, function () {
          return serverBackend.dleStream(src, page, ep);
        }, function () {
          return localBackend.dleStream(src, page, ep);
        });
      }
    };

    /* Кэш готових потоків на 30 хв (підписи Moon і токени Ashdi живуть довше).
       Ключ — джерело + тайтл + озвучка + серія. Потрібен, щоб на iOS запускати плеєр
       синхронно в обробнику натискання: video.play() зі звуком iOS дозволяє лише
       одразу після жесту, а резолв через проксі триває кілька секунд. */
    var streamCache = createCache(300, 30 * 60 * 1000);
    var streamPending = {};
    /* Для діагностики й scripts/test-ui.js. */
    root.Lampa.ua_sources_streams = streamCache;

    function fetchStream(key, resolver) {
      var hit = streamCache.get(key);
      if (hit) return Promise.resolve(hit);
      if (streamPending[key]) return streamPending[key];
      var p = Promise.resolve().then(resolver).then(function (stream) {
        delete streamPending[key];
        if (stream && stream.url) streamCache.set(key, stream);
        return stream;
      }, function (err) {
        delete streamPending[key];
        throw err;
      });
      streamPending[key] = p;
      return p;
    }

    function isAndroid() {
      try {
        return !!(Lampa.Platform && Lampa.Platform.is && Lampa.Platform.is('android'));
      } catch (e) {
        return false;
      }
    }

    /* Платформу перевіряємо на кожному виклику: Lampa.Platform може визначитися пізніше. */
    setPlayerOrder(function () {
      return isAndroid() ? PLAYER_ORDER_ANDROID : PLAYER_ORDER_WEB;
    });

    /* iOS/iPadOS (Safari, PWA, WebView): запуск відео лише в межах жесту користувача. */
    function needsGesture() {
      if (isAndroid()) return false;
      try {
        if (Lampa.Platform && Lampa.Platform.is && Lampa.Platform.is('apple')) return true;
      } catch (e) {}
      var nav = root.navigator || (typeof navigator !== 'undefined' ? navigator : null);
      var ua = nav && nav.userAgent ? String(nav.userAgent) : '';
      if (/iPhone|iPad|iPod/i.test(ua)) return true;
      if (/Macintosh/i.test(ua) && nav.maxTouchPoints > 1) return true;
      /* Без MediaSource лише на сенсорних пристроях: старі Tizen/webOS теж без MSE,
         але автозапуск там дозволено, і зайве друге натискання їм не потрібне. */
      var touch = !!(nav && nav.maxTouchPoints > 0) || (root.document && 'ontouchstart' in root);
      if (touch && root.document && !root.MediaSource && !root.WebKitMediaSource && !root.ManagedMediaSource) return true;
      return false;
    }

    function sourceById(id) {
      var i;
      for (i = 0; i < SOURCES.length; i++) if (SOURCES[i].id === id) return SOURCES[i];
      return SOURCES[0];
    }

    function addSettings() {
      if (!Lampa.SettingsApi || !Lampa.SettingsApi.addComponent) return;
      Lampa.SettingsApi.addComponent({
        component: SETTINGS_ID,
        name: 'Українські джерела',
        icon: ICON
      });
      Lampa.SettingsApi.addParam({
        component: SETTINGS_ID,
        param: {
          name: 'uas_server',
          type: 'select',
          values: { auto: 'Авто', off: 'Вимкнено' },
          'default': 'auto'
        },
        field: {
          name: 'Сервер',
          description: 'Авто — пошук, серії й потоки готує сервер (1–2 запити замість 5–15, швидше на телефоні й телевізорі); якщо сервер не відповідає, плагін працює сам через проксі. Вимкнено — завжди сам'
        }
      });
      Lampa.SettingsApi.addParam({
        component: SETTINGS_ID,
        param: {
          name: 'uas_server_url',
          type: 'input',
          values: '',
          'default': '',
          placeholder: DEFAULT_SERVER
        },
        field: {
          name: 'Адреса сервера',
          description: 'Свій сервер (stremio/server.js з репозиторію). За замовчуванням: ' + DEFAULT_SERVER
        }
      });
      var i;
      for (i = 0; i < SOURCES.length; i++) {
        (function (source) {
          Lampa.SettingsApi.addParam({
            component: SETTINGS_ID,
            param: {
              name: 'uas_src_' + source.id,
              type: 'trigger',
              'default': true
            },
            field: {
              name: source.name,
              description: source.dead ? source.descr + ' — зараз недоступно' : source.descr + '. Шукати на ' + source.host.replace(/^https?:\/\//, '')
            }
          });
        })(SOURCES[i]);
      }
      for (i = 0; i < SOURCES.length; i++) {
        if (!SOURCES[i].login) continue;
        (function (source) {
          Lampa.SettingsApi.addParam({
            component: SETTINGS_ID,
            param: {
              name: 'uas_cookie_' + source.id,
              type: 'input',
              values: '',
              'default': '',
              placeholder: 'dle_user_id=…; dle_password=…'
            },
            field: {
              name: 'Cookie входу ' + source.name,
              description: 'Без входу ' + source.name + ' поза Україною показує лише трейлер серій. Увійдіть на сайті в браузері й скопіюйте cookie dle_user_id і dle_password. Працює в застосунку Android (нативний запит)'
            }
          });
        })(SOURCES[i]);
      }
      for (i = 0; i < SOURCES.length; i++) {
        (function (source) {
          Lampa.SettingsApi.addParam({
            component: SETTINGS_ID,
            param: {
              name: 'uas_host_' + source.id,
              type: 'input',
              values: '',
              'default': '',
              placeholder: source.host
            },
            field: {
              name: 'Адреса ' + source.name,
              description: 'Дзеркало, якщо основна адреса не відкривається. За замовчуванням: ' + source.host
            }
          });
        })(SOURCES[i]);
      }
      Lampa.SettingsApi.addParam({
        component: SETTINGS_ID,
        param: {
          name: 'uas_host_ashdi',
          type: 'input',
          values: '',
          'default': '',
          placeholder: ASHDI
        },
        field: {
          name: 'Адреса Ashdi',
          description: 'Дзеркало плеєра Ashdi. За замовчуванням адреса з AnimeON, запас: ' + ASHDI
        }
      });
      Lampa.SettingsApi.addParam({
        component: SETTINGS_ID,
        param: {
          name: 'uas_host_moon',
          type: 'input',
          values: '',
          'default': '',
          placeholder: MOON
        },
        field: {
          name: 'Адреса Moon',
          description: 'Дзеркало плеєра Moon. За замовчуванням: ' + MOON
        }
      });
      Lampa.SettingsApi.addParam({
        component: SETTINGS_ID,
        param: {
          name: 'uas_host_fenix',
          type: 'input',
          values: '',
          'default': '',
          placeholder: FENIX
        },
        field: {
          name: 'Адреса Fenix',
          description: 'Дзеркало плеєра Fenix. За замовчуванням: ' + FENIX
        }
      });
      Lampa.SettingsApi.addParam({
        component: SETTINGS_ID,
        param: {
          name: 'uas_proxy',
          type: 'input',
          values: '',
          'default': '',
          placeholder: 'https://proxy.example/?url={url}'
        },
        field: {
          name: 'Проксі запитів',
          description: 'Порожньо — вбудований проксі на всіх пристроях (український IP: без нього UAKino, Eneyida й Ashdi не працюють). Свій проксі: адреса з {url}. Напряму без проксі: off'
        }
      });
    }

    function rewritePlayer(url) {
      var kind = playerKind(url);
      var custom = '';
      if (kind === 'moon') custom = hostFor('moon', '');
      if (kind === 'fenix') custom = hostFor('fenix', '');
      if (kind === 'ashdi') custom = hostFor('ashdi', '');
      if (!custom) return url;
      return String(url).replace(/^https?:\/\/[^\/]+/i, custom);
    }

    function addButton(e) {
      try {
        if (!e || !e.object || !e.object.activity || !e.object.activity.render) return;
        var render = e.object.activity.render();
        if (!render || !render.find || render.find('.view--ua-sources').length) return;
        var movie = e.data && e.data.movie ? e.data.movie : {};
        var btn = $jq('<div class="full-start__button selector view--ua-sources uas_btn"></div>');
        btn.attr('data-subtitle', 'Українські джерела ' + VERSION);
        btn.append($jq(BUTTON_ICON));
        btn.append($jq('<span>Українські джерела</span>'));
        btn.on('hover:enter', function () {
          Lampa.Activity.push({
            url: '',
            title: 'Українські джерела',
            component: 'ua_sources',
            /* search не передаємо: тоді кнопка пошуку у фільтрі — лише іконка, як у WTCH;
               search_one/search_two Lampa.Filter бере для готових варіантів запиту. */
            search_one: movie.title || movie.name || '',
            search_two: movie.original_title || movie.original_name || '',
            movie: movie,
            page: 1
          });
        });
        /* Поруч з іншими онлайн-кнопками, інакше одразу після торентів; чужі кнопки не чіпаємо. */
        var online = render.find('.view--online').last();
        var torrent = render.find('.view--torrent').first();
        var buttons = render.find('.full-start-new__buttons, .full-start__buttons').first();
        if (online.length) online.after(btn);
        else if (torrent.length) torrent.after(btn);
        else if (buttons.length) buttons.append(btn);
        else return;
        try {
          if (Lampa.Controller.enabled().name === 'full_start') Lampa.Controller.toggle('full_start');
        } catch (err) {}
      } catch (e2) {
        debug('кнопка', e2);
      }
    }

    /* Порожній Explorer для дуже старих версій Lampa: та сама розмітка голови й списку. */
    function createExplorer(object) {
      if (typeof Lampa.Explorer === 'function') {
        try {
          return new Lampa.Explorer(object);
        } catch (e) {
          debug('explorer', e);
        }
      }
      var html = $jq('<div class="uas_explorer"><div class="explorer__files"><div class="explorer__files-head"></div><div class="explorer__files-body"></div></div></div>');
      return {
        render: function () {
          return html;
        },
        appendHead: function (el) {
          html.find('.explorer__files-head').append(el);
        },
        appendFiles: function (el) {
          html.find('.explorer__files-body').append(el);
        },
        destroy: function () {
          html.remove();
        }
      };
    }

    /* Запасний фільтр, якщо Lampa.Filter немає: ті самі кнопки й той самий Lampa.Select. */
    function createFilter(object) {
      if (typeof Lampa.Filter === 'function') {
        try {
          return new Lampa.Filter(object);
        } catch (e) {
          debug('filter', e);
        }
      }
      var line = $jq('<div class="uas_filter">' +
        '<div class="simple-button simple-button--filter selector filter--search"><span>Пошук</span></div>' +
        '<div class="simple-button simple-button--filter selector filter--sort"><span>Джерело</span><div class="hide"></div></div>' +
        '<div class="simple-button simple-button--filter selector filter--filter"><span>Фільтр</span><div class="hide"></div></div>' +
        '</div>');
      var data = { sort: [], filter: [] };
      var api = {
        onSelect: function () {},
        onBack: function () {},
        onSearch: function () {},
        set: function (type, items) {
          data[type] = items;
        },
        chosen: function (type, list) {
          line.find('.filter--' + type + ' > div').text(list.join(', ')).toggleClass('hide', !list.length);
        },
        render: function () {
          return line;
        },
        show: function (title, type) {
          var where = data[type] || [];
          Lampa.Select.show({
            title: title,
            items: where,
            onBack: function () {
              api.onBack();
            },
            onSelect: function (a) {
              if (a.items) {
                Lampa.Select.show({
                  title: a.title,
                  items: a.items,
                  onBack: function () {
                    api.show(title, type);
                  },
                  onSelect: function (b) {
                    api.onSelect(type, a, b);
                  }
                });
              } else api.onSelect(type, a);
            }
          });
        },
        destroy: function () {
          line.remove();
        }
      };
      line.find('.filter--search').on('hover:enter', function () {
        if (!Lampa.Input || !Lampa.Input.edit) return;
        Lampa.Input.edit({ title: 'Пошук', value: object.search || object.search_one || '', free: true, nosave: true }, function (value) {
          api.onSearch(value);
        });
      });
      line.find('.filter--sort').on('hover:enter', function () {
        api.show('Джерело', 'sort');
      });
      line.find('.filter--filter').on('hover:enter', function () {
        api.show('Фільтр', 'filter');
      });
      return api;
    }

    function storeGet(key) {
      var v;
      try {
        v = Lampa.Storage.get(key, '{}');
      } catch (e) {
        v = {};
      }
      if (typeof v === 'string') {
        try {
          v = JSON.parse(v || '{}');
        } catch (e2) {
          v = {};
        }
      }
      return v && typeof v === 'object' ? v : {};
    }

    /* Зберігаємо не більше 300 карток: найстаріші (за ts) викидаємо. */
    function storeSet(key, data) {
      var keys = [];
      var k;
      for (k in data) if (data.hasOwnProperty(k)) keys.push(k);
      if (keys.length > 300) {
        keys.sort(function (a, b) {
          return (data[a] && data[a].ts || 0) - (data[b] && data[b].ts || 0);
        });
        var i;
        for (i = 0; i < keys.length - 300; i++) delete data[keys[i]];
      }
      try {
        Lampa.Storage.set(key, data);
      } catch (e) {}
    }

    function esc(s) {
      return String(s === undefined || s === null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/\$/g, '&#36;').replace(/\{/g, '&#123;');
    }

    function fillTemplate(html, data) {
      return html.replace(/\{(\w+)\}/g, function (m, k) {
        return data && data[k] !== undefined && data[k] !== null ? String(data[k]) : '';
      });
    }

    /* Шаблони реєструються в Lampa.Template (boot), запасний шлях — власна підстановка. */
    function tpl(name, data) {
      try {
        if (Lampa.Template && Lampa.Template.get) {
          var t = Lampa.Template.get(name, data || {});
          if (t && t.length && t.jquery) return t;
          if (typeof t === 'string' && t) return $jq(t);
        }
      } catch (e) {}
      return $jq(fillTemplate(TPL[name], data || {}));
    }

    function sourceAvailable(source) {
      if (!source || !enabled(source.id)) return false;
      /* «Мертве» джерело оживає, якщо в налаштуваннях вказано дзеркало. */
      return !(source.dead && !String(setting('uas_host_' + source.id, '') || '').trim());
    }

    function availableSources() {
      var out = [];
      var i;
      for (i = 0; i < SOURCES.length; i++) if (sourceAvailable(SOURCES[i])) out.push(SOURCES[i]);
      return out;
    }

    function bestScore(list) {
      var best = 0;
      var i;
      for (i = 0; i < list.length; i++) {
        var s = list[i].score === undefined ? 100 : Number(list[i].score) || 0;
        if (s > best) best = s;
      }
      return best;
    }

    function secondsToTime(sec) {
      sec = Math.round(Number(sec) || 0);
      if (sec <= 0) return '';
      try {
        if (Lampa.Utils && Lampa.Utils.secondsToTime) return Lampa.Utils.secondsToTime(sec, true);
      } catch (e) {}
      var h = Math.floor(sec / 3600);
      var m = Math.floor(sec % 3600 / 60);
      var s = sec % 60;
      return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
    }

    function tmdbImage(path, size) {
      if (!path) return '';
      try {
        if (Lampa.TMDB && Lampa.TMDB.image) return Lampa.TMDB.image('t/p/' + (size || 'w300') + path);
      } catch (e) {}
      return 'https://image.tmdb.org/t/p/' + (size || 'w300') + path;
    }

    function SourcesComponent(object) {
      var self = this;
      var movie = object.movie || {};
      var scroll = new Lampa.Scroll({ mask: true, over: true });
      var files = createExplorer(object);
      var filter = createFilter(object);
      var destroyed = false;
      var last = null;
      var images = [];
      var queries = movieQueries(movie);
      var year = movieYear(movie);
      var title = movieTitle(movie);
      var serial = movieSerial(movie);
      var manual = false;
      var tmdbJob = null;
      var movieKey = String(movie.source || 'tmdb') + ':' + String(movie.id || title);
      var source = null;
      var found = {};
      var foundInfo = {};
      var token = 0;
      /* Поточний стан списку: results/resultIdx; AnimeON — voices/voiceIdx/page;
         DLE — dle (сторінка), seasonIdx, voiceIdx, offset. */
      var view = {};
      var entries = [];
      var tmdbSeasons = {};
      /* Запити пошуку на сервер для цієї картки: id джерела → проміс відповіді. */
      var serverJobs = {};

      function alive(fn) {
        return function (v) {
          if (!destroyed) fn(v);
        };
      }

      /* Колбек лише для актуального запиту: зміна джерела/фільтра скасовує старі. */
      function current(t, fn) {
        return function (v) {
          if (!destroyed && t === token) fn(v);
        };
      }

      function failText(err) {
        var msg = err && err.message ? err.message : 'Невідома помилка';
        if (err && err.status === 0) return 'Немає з\'єднання з джерелом. На телевізорі в браузері інколи потрібен проксі в налаштуваннях.';
        return msg;
      }

      /* ---------- Збережений вибір і історія для цієї картки ---------- */

      function choice() {
        return storeGet('uas_choice')[movieKey] || {};
      }

      function saveChoice(patch) {
        var all = storeGet('uas_choice');
        var c = all[movieKey] || {};
        var k;
        for (k in patch) if (patch.hasOwnProperty(k)) c[k] = patch[k];
        c.ts = Date.now();
        all[movieKey] = c;
        storeSet('uas_choice', all);
      }

      function sourceChoice() {
        var by = choice().by || {};
        return source && by[source.id] ? by[source.id] : {};
      }

      function saveSourceChoice(patch) {
        if (!source) return;
        var by = choice().by || {};
        var s = by[source.id] || {};
        var k;
        for (k in patch) if (patch.hasOwnProperty(k)) s[k] = patch[k];
        by[source.id] = s;
        saveChoice({ by: by });
      }

      function watched() {
        return storeGet('uas_watched')[movieKey] || null;
      }

      function setWatched(w) {
        var all = storeGet('uas_watched');
        w.ts = Date.now();
        all[movieKey] = w;
        storeSet('uas_watched', all);
        updateWatched();
      }

      /* ---------- Каркас: Explorer, фільтр, прокрутка ---------- */

      function closeSelect() {
        try {
          if ($jq('body').hasClass('selectbox--open') && Lampa.Select && Lampa.Select.close) Lampa.Select.close();
        } catch (e) {}
      }

      function clearImages() {
        var i;
        for (i = 0; i < images.length; i++) {
          images[i].onerror = function () {};
          images[i].onload = function () {};
          images[i].src = '';
        }
        images = [];
      }

      function reset() {
        last = null;
        entries = [];
        prefetchQueue = [];
        clearImages();
        if (scroll.clear) scroll.clear();
        else scroll.body().empty();
      }

      function loading(status) {
        if (!self.activity) return;
        if (status) {
          if (self.activity.loader) self.activity.loader(true);
          return;
        }
        if (self.activity.loader) self.activity.loader(false);
        if (self.activity.toggle) self.activity.toggle();
      }

      function bindFocus(el) {
        el.on('hover:focus', function (e) {
          last = e && e.target ? e.target : el[0];
          try {
            scroll.update($jq(last), true);
          } catch (err) {}
        });
      }

      function sourceSubtitle(src) {
        var info = foundInfo[src.id];
        if (!info) return src.descr;
        if (info.error) return 'Помилка: ' + info.error;
        if (!info.count) return 'Нічого не знайдено';
        return 'Знайдено: ' + info.count;
      }

      function refreshSort() {
        var list = availableSources();
        var items = [];
        var i;
        for (i = 0; i < list.length; i++) {
          items.push({
            title: list[i].name,
            subtitle: sourceSubtitle(list[i]),
            source: list[i].id,
            selected: !!(source && source.id === list[i].id)
          });
        }
        filter.set('sort', items);
        filter.chosen('sort', [source ? source.name : 'пошук…']);
      }

      function group(stype, groupTitle, labels, index) {
        var items = [];
        var i;
        for (i = 0; i < labels.length; i++) items.push({ title: labels[i], selected: i === index, index: i });
        return { title: groupTitle, subtitle: labels[index] || '', stype: stype, items: items };
      }

      function resultLabel(item) {
        var parts = [item.title, item.year];
        if (item.season) parts.push(item.season + ' сезон');
        if (!item.season && item.type) parts.push(TYPE_LABEL[item.type] || item.type);
        return parts.filter(Boolean).join(' · ');
      }

      function rangeLabels(total, firstOf, lastOf) {
        var labels = [];
        var pages = Math.ceil(total / 100);
        var p;
        for (p = 0; p < pages; p++) labels.push(firstOf(p) + '–' + lastOf(p));
        return labels;
      }

      function seasonLabel(season) {
        return season.season ? season.season + ' сезон' : 'Інші плеєри';
      }

      function isFilmSeason(season) {
        var i;
        if (!season || !season.voices.length) return false;
        for (i = 0; i < season.voices.length; i++) {
          var eps = season.voices[i].episodes;
          if (eps.length !== 1 || eps[0].episode) return false;
        }
        return true;
      }

      /* Кнопка «Фільтр»: результат пошуку, сезон, озвучка, сторінка серій, інший запит. */
      function updateFilter() {
        var items = [];
        var chosen = [];
        var tail = [];
        if (view.results && view.results.length > 1) {
          var labels = [];
          var r;
          for (r = 0; r < view.results.length; r++) labels.push(resultLabel(view.results[r]));
          items.push(group('result', 'Результат пошуку', labels, view.resultIdx));
        }
        if (view.dle) {
          var tree = view.dle.tree;
          var season = tree[view.seasonIdx] || tree[0];
          var film = isFilmSeason(season);
          if (tree.length > 1) {
            var sl = [];
            var s;
            for (s = 0; s < tree.length; s++) sl.push(seasonLabel(tree[s]));
            items.push(group('season', 'Сезон', sl, view.seasonIdx));
          }
          if (season && season.season && !film) chosen.push('Сезон: ' + season.season);
          if (season && film) addPlayerGroup(items, tail, dlePlayers(season, null, true));
          if (season && !film) {
            var vl = [];
            var v;
            for (v = 0; v < season.voices.length; v++) vl.push(season.voices[v].name + ' · ' + season.voices[v].episodes.length + ' сер.');
            if (season.voices.length > 1) items.push(group('voice', 'Озвучка', vl, view.voiceIdx));
            var voice = season.voices[view.voiceIdx] || season.voices[0];
            if (voice) {
              chosen.push(voice.name);
              addPlayerGroup(items, tail, dlePlayers(season, voice, false));
              if (voice.episodes.length > 100) {
                var eps = voice.episodes;
                var pl = rangeLabels(eps.length, function (p) {
                  return eps[p * 100].episode || p * 100 + 1;
                }, function (p) {
                  var e = eps[Math.min(eps.length, (p + 1) * 100) - 1];
                  return e.episode || Math.min(eps.length, (p + 1) * 100);
                });
                items.push(group('page', 'Серії', pl, Math.floor(view.offset / 100)));
                chosen.push(pl[Math.floor(view.offset / 100)]);
              }
            }
          }
        } else if (view.voices && view.voices.length) {
          var al = [];
          var a;
          for (a = 0; a < view.voices.length; a++) al.push(voiceLabel(view.voices[a]));
          if (view.voices.length > 1) items.push(group('voice', 'Озвучка', al, view.voiceIdx));
          if (!view.film) chosen.push(al[view.voiceIdx] || al[0]);
          var cv = view.voices[view.voiceIdx] || view.voices[0];
          addPlayerGroup(items, tail, cv.players.map(function (p) {
            return { name: p.name, label: p.name + (p.episodesCount ? ' · ' + p.episodesCount + ' сер.' : '') };
          }));
          if (view.total > 100) {
            var total = view.total;
            var ranges = rangeLabels(total, function (p) {
              return p * 100 + 1;
            }, function (p) {
              return Math.min(total, (p + 1) * 100);
            });
            items.push(group('page', 'Серії', ranges, view.page || 0));
            chosen.push(ranges[view.page || 0]);
          }
        }
        items.push({ title: 'Інший запит', subtitle: manual ? queries[0] : '', stype: 'query' });
        chosen = chosen.concat(tail);
        filter.set('filter', items);
        filter.chosen('filter', chosen.length ? [chosen.join(' · ')] : []);
        refreshSort();
      }

      /* ---------- Вибір плеєра: «Авто» або конкретний (обраний перший, решта — запас) ---------- */

      function addPlayerGroup(items, tail, players) {
        if (!players.length) return;
        var labels = ['Авто'];
        var idx = 0;
        var i;
        for (i = 0; i < players.length; i++) {
          labels.push(players[i].label);
          if (players[i].name === view.playerPref) idx = i + 1;
        }
        if (players.length > 1 || idx) {
          var g = group('player', 'Плеєр', labels, idx);
          for (i = 0; i < players.length; i++) g.items[i + 1].player = players[i].name;
          items.push(g);
        }
        if (idx) tail.push(players[idx - 1].name);
      }

      /* Плеєри DLE: для серіалу — плеєри озвучки з кількістю серій, для фільму — усі озвучки разом. */
      function dlePlayers(season, voice, film) {
        var names = [];
        var v;
        var p;
        var voices = film ? season.voices : [voice];
        for (v = 0; v < voices.length; v++) for (p = 0; p < voices[v].players.length; p++) if (names.indexOf(voices[v].players[p]) < 0) names.push(voices[v].players[p]);
        names = orderPlayers(names, '', function (n) {
          return n;
        });
        return names.map(function (n) {
          if (film) return { name: n, label: n };
          var count = 0;
          var e;
          for (e = 0; e < voice.episodes.length; e++) if (episodeHasPlayer(voice.episodes[e], n)) count++;
          return { name: n, label: n + ' · ' + count + ' сер.' };
        });
      }

      function episodeHasPlayer(ep, name) {
        var i;
        for (i = 0; i < (ep.sources || []).length; i++) if (ep.sources[i].player === name) return true;
        return false;
      }

      function streamPlayer(stream) {
        return stream && (stream.via || stream.player) || '';
      }

      /* Серія DLE з джерелами в порядку резолву для обраного плеєра. */
      function orderedEpisode(ep, pref) {
        var copy = {};
        var k;
        for (k in ep) if (ep.hasOwnProperty(k)) copy[k] = ep[k];
        copy.sources = orderPlayers(ep.sources || [], pref, sourcePlayerOf);
        return copy;
      }

      function findPlayer(voice, name) {
        var i;
        if (name) for (i = 0; i < voice.players.length; i++) if (voice.players[i].name === name) return voice.players[i];
        return null;
      }

      /* Список серій AnimeON — за обраним плеєром, в «Авто» — за плеєром з найбільшою кількістю серій. */
      function listPlayerFor(voice) {
        return findPlayer(voice, view.playerPref) || bestListPlayer(voice.players);
      }

      /* Обраний плеєр не дав потоку — кажемо, через що граємо. */
      function fallbackNotice(pref, stream, available) {
        var actual = streamPlayer(stream);
        if (pref && available && actual && actual !== pref && !stream.external) noty(pref + ' недоступний, граю через ' + actual);
      }

      /* ---------- Порожньо / помилка: заглушка в стилі online-empty ---------- */

      function showEmpty(head, text, buttons) {
        reset();
        var html = tpl('uas_prestige_empty', { title: esc(head), text: esc(text) });
        var box = html.find('.online-empty__buttons');
        var i;
        for (i = 0; i < buttons.length; i++) {
          (function (kind) {
            var b = $jq('<div class="online-empty__button selector"></div>');
            if (kind === 'query') {
              b.text('Інший запит');
              b.on('hover:enter', askQuery);
            } else {
              b.text('Змінити джерело');
              b.on('hover:enter', function () {
                refreshSort();
                filter.show('Джерело', 'sort');
              });
            }
            bindFocus(b);
            box.append(b);
          })(buttons[i]);
        }
        if (!buttons.length) box.remove();
        scroll.append(html);
        last = box.find('.selector')[0] || null;
        updateFilter();
        loading(false);
      }

      function showError(err, extra) {
        showEmpty((source ? source.name + ': ' : '') + 'помилка', failText(err) + (extra || ''), ['source', 'query']);
      }

      function showNotFound() {
        var tried = queries.slice(0, 4).join('», «');
        showEmpty('Нічого не знайдено', source.name + ': нічого за запитами «' + (tried || title) + '».' + (source.anime ? ' ' + source.name + ' — це лише аніме.' : '') + ' Оберіть інше джерело або змініть запит.', ['source', 'query']);
      }

      /* ---------- Пошук ---------- */

      function titlesReady() {
        if (manual) return Promise.resolve();
        if (!tmdbJob) {
          tmdbJob = tmdbTitles(movie).then(function (extra) {
            if (!manual) queries = mergeQueries(extra, queries);
          });
        }
        return tmdbJob;
      }

      function searchQuery() {
        return { movie: movie, queries: queries, year: year, serial: serial, manual: manual };
      }

      function localSearch(src) {
        return titlesReady().then(function () {
          if (!queries.length) return [];
          return localBackend.search(src, searchQuery());
        });
      }

      /* Пошук на сервері — два запити: перше запитане джерело (обране або перше в автовиборі)
         окремо, щоб не чекати найповільнішого сайту, і всі інші разом. Джерело, яке сервер
         не встиг (pending), перепитуємо окремо — сервер тим часом допрацював його в кеш. */
      function serverSearchFor(src) {
        if (!serverJobs[src.id]) {
          var rest = availableSources().filter(function (s) {
            return s.id !== src.id && !serverJobs[s.id] && serverReady(s);
          });
          var one = serverBackend.searchMany([src], searchQuery());
          serverJobs[src.id] = one;
          if (rest.length) {
            var many = serverBackend.searchMany(rest, searchQuery());
            many.then(null, function () {});
            rest.forEach(function (s) {
              serverJobs[s.id] = many;
            });
          }
        }
        return serverJobs[src.id].then(function (d) {
          if (!manual && d.queries && d.queries.length) queries = d.queries;
          var r = d.results && d.results[src.id];
          if (r && r.pending) return serverBackend.search(src, searchQuery());
          return unpackSearch(r);
        });
      }

      function searchSource(src) {
        if (found[src.id]) return found[src.id];
        var p;
        if (queries.length && serverReady(src)) {
          p = serverSearchFor(src).then(null, function (err) {
            if (!err || (!err.infra && !err.slow)) throw err;
            if (err.infra && Date.now() >= serverDownUntil) serverDown(err);
            return localSearch(src);
          });
        } else p = localSearch(src);
        found[src.id] = p;
        p.then(function (list) {
          if (found[src.id] !== p) return;
          foundInfo[src.id] = { count: list.length };
          if (!destroyed) refreshSort();
        }, function (err) {
          if (found[src.id] !== p) return;
          delete found[src.id];
          foundInfo[src.id] = { error: failText(err) };
          if (!destroyed) refreshSort();
        });
        return p;
      }

      function relevant(list) {
        if (!list || !list.length) return false;
        return manual || bestScore(list) >= 50;
      }

      /* Джерело за замовчуванням: останнє вибране для картки, інакше перше,
         де щось знайдено (пошук іде в усіх паралельно, вибір — за порядком). */
      function begin() {
        var list = availableSources();
        if (!list.length) {
          showEmpty('Усі джерела вимкнено', 'Увімкніть хоча б одне джерело в налаштуваннях: Українські джерела.', []);
          return;
        }
        if (!queries.length) {
          showEmpty('Немає назви для пошуку', 'У картки немає назви. Введіть запит вручну.', ['query']);
          return;
        }
        var saved = choice().source;
        var i;
        for (i = 0; i < list.length; i++) {
          if (list[i].id === saved) {
            openSource(list[i]);
            return;
          }
        }
        autoPick(list);
      }

      function autoPick(list) {
        var t = ++token;
        source = null;
        view = {};
        reset();
        loading(true);
        updateFilter();
        var i;
        for (i = 0; i < list.length; i++) searchSource(list[i]).then(function () {}, function () {});
        var fallback = null;
        function step(i) {
          if (i >= list.length) {
            if (fallback) {
              source = fallback.source;
              showResults(fallback.list, t);
              return;
            }
            source = list[0];
            var errs = 0;
            var k;
            for (k = 0; k < list.length; k++) if (foundInfo[list[k].id] && foundInfo[list[k].id].error) errs++;
            showEmpty('Нічого не знайдено', errs === list.length ? 'Жодне джерело не відповіло. Перевірте з\'єднання або проксі в налаштуваннях.' : 'Жодне джерело не знайшло «' + (queries[0] || title) + '». Спробуйте інший запит.', ['query', 'source']);
            return;
          }
          searchSource(list[i]).then(current(t, function (res) {
            if (relevant(res)) {
              source = list[i];
              showResults(res, t);
              return;
            }
            if (res.length && !fallback) fallback = { source: list[i], list: res };
            step(i + 1);
          }), current(t, function () {
            step(i + 1);
          }));
        }
        step(0);
      }

      function openSource(src) {
        source = src;
        var t = ++token;
        view = {};
        reset();
        loading(true);
        updateFilter();
        searchSource(src).then(current(t, function (list) {
          if (!list.length) {
            showNotFound();
            return;
          }
          showResults(list, t);
        }), current(t, function (err) {
          showError(err);
        }));
      }

      function changeSource(id) {
        var list = availableSources();
        var i;
        for (i = 0; i < list.length; i++) {
          if (list[i].id === id) {
            saveChoice({ source: id });
            openSource(list[i]);
            return true;
          }
        }
        return false;
      }

      function itemKey(item) {
        return String(item.url || item.id || item.title);
      }

      function showResults(list, t) {
        var saved = sourceChoice().result;
        var idx = -1;
        var i;
        if (saved) for (i = 0; i < list.length; i++) if (itemKey(list[i]) === saved) idx = i;
        if (idx < 0) {
          var best = bestScore(list);
          for (i = 0; i < list.length; i++) {
            var s = list[i].score === undefined ? 100 : list[i].score;
            if (s === best) {
              idx = i;
              break;
            }
          }
        }
        view = { results: list, resultIdx: idx < 0 ? 0 : idx };
        openItem(t);
      }

      function openItem(t) {
        var item = view.results[view.resultIdx];
        loading(true);
        if (source.engine === 'dle') loadDle(item, t);
        else loadAnimeon(item, t);
      }

      function askQuery() {
        if (!Lampa.Input || !Lampa.Input.edit) return;
        Lampa.Input.edit({
          title: 'Пошук',
          value: queries[0] || title || '',
          free: true,
          nosave: true
        }, function (value) {
          runQuery(value);
          self.start();
        });
      }

      function runQuery(value) {
        var q = String(value || '').trim();
        if (q.length < 2 || (manual && q === queries[0])) return;
        queries = [q];
        year = '';
        manual = true;
        found = {};
        serverJobs = {};
        foundInfo = {};
        if (source) openSource(source);
        else autoPick(availableSources());
      }

      /* ---------- AnimeON: озвучки → серії ---------- */

      function animeonHash(item, ep) {
        var base = item.original || item.title;
        try {
          return Lampa.Utils && Lampa.Utils.hash ? Lampa.Utils.hash([1, '', ep.episode, base].join('')) : '';
        } catch (e) {
          return '';
        }
      }

      function animeonFilm(item) {
        return /movie|film|фільм/i.test(String(item.type || '')) || (Number(item.episodes) === 1 && serial !== true);
      }

      function indexByName(list, name) {
        var i;
        if (name) for (i = 0; i < list.length; i++) if (list[i].name === name) return i;
        return 0;
      }

      function loadAnimeon(item, t) {
        backend.translations(item).then(current(t, function (voices) {
          view.voices = voices;
          if (!voices.length) {
            showEmpty(item.title, 'Озвучок не знайдено.', ['source', 'query']);
            return;
          }
          var c = sourceChoice();
          view.voiceIdx = indexByName(voices, c.voice);
          view.film = animeonFilm(item);
          view.playerPref = c.player || '';
          var w = watched();
          view.page = 0;
          if (w && w.source === source.id && w.episode && w.voice === voices[view.voiceIdx].name) view.page = Math.floor((Number(w.episode) - 1) / 100);
          if (view.film) drawAnimeonFilm(item);
          else loadAnimeonPage(item, t);
        }), current(t, function (err) {
          showError(err);
        }));
      }

      function maxEpisodes(voice) {
        var n = 0;
        var p;
        for (p = 0; p < voice.players.length; p++) n = Math.max(n, voice.players[p].episodesCount || 0);
        return n;
      }

      /* Фільм: одна картка на кожну озвучку, серію беремо при натисканні. */
      function drawAnimeonFilm(item) {
        var list = [];
        var i;
        for (i = 0; i < view.voices.length; i++) {
          (function (voice) {
            var pref = view.playerPref;
            var player = listPlayerFor(voice);
            var eps = null;
            list.push({
              title: item.title || title,
              number: 0,
              season: 0,
              episode: 0,
              voice: voice.name,
              image: movie.backdrop_path ? tmdbImage(movie.backdrop_path) : item.poster,
              time: movie.runtime ? secondsToTime(movie.runtime * 60) : '',
              info: [voiceLabel(voice)],
              player: orderPlayers(voice.players, pref, playerNameOf)[0].name,
              hash: animeonHash(item, { episode: 1 }),
              key: animeonKey(item, voice, { episode: 'film' }, pref),
              /* Фільм: у Ashdi/Moon його «серія» має номер 0 і видна лише з fromStart. Беремо список
                 плеєра картки, а якщо там порожньо — наступного плеєра озвучки. Номер — 1 (як у хеші
                 картки), film — щоб інші плеєри брали свій єдиний запис незалежно від номера. */
              resolve: function () {
                var tries = [player].concat(orderPlayers(voice.players, pref, playerNameOf).filter(function (p) { return p !== player; }));
                function attempt(i) {
                  if (i >= tries.length) return Promise.reject(error('Відео не знайдено', 404));
                  return backend.episodes(item, tries[i], voice, 0, 100, true).then(function (page) {
                    if (!page.episodes.length) return attempt(i + 1);
                    player = tries[i];
                    eps = [{ id: page.episodes[0].id, episode: 1, poster: page.episodes[0].poster || '', film: true }];
                    return backend.animeonStream(item, voice, player, eps[0], pref);
                  }, function (err) {
                    if (i + 1 < tries.length) return attempt(i + 1);
                    throw err;
                  });
                }
                return attempt(0);
              },
              launch: function (stream) {
                launchAnimeon(item, voice, player, eps || [{ episode: 1, film: true }], 0, stream, pref);
              }
            });
          })(view.voices[i]);
        }
        updateFilter();
        draw(list);
      }

      function loadAnimeonPage(item, t) {
        var voice = view.voices[view.voiceIdx] || view.voices[0];
        var pref = view.playerPref;
        var player = listPlayerFor(voice);
        var first = orderPlayers(voice.players, pref, playerNameOf)[0].name;
        var known = findPlayer(voice, pref) ? player.episodesCount || maxEpisodes(voice) : maxEpisodes(voice);
        var skip = (view.page || 0) * 100;
        if (known && skip >= known) {
          view.page = 0;
          skip = 0;
        }
        loading(true);
        backend.episodes(item, player, voice, skip, 100).then(current(t, function (page) {
          var eps = page.episodes;
          view.total = page.total || known || eps.length;
          if (!eps.length) {
            updateFilter();
            showEmpty(item.title, 'Серій не знайдено для озвучки «' + voice.name + '».', ['source', 'query']);
            return;
          }
          var list = [];
          var i;
          for (i = 0; i < eps.length; i++) {
            (function (ep, index) {
              var n = ep.episode || (skip + index + 1);
              list.push({
                title: 'Серія ' + n,
                number: n,
                season: 0,
                episode: n,
                voice: voice.name,
                image: ep.poster || '',
                info: [voiceLabel(voice)],
                player: first,
                hash: animeonHash(item, ep),
                key: animeonKey(item, voice, ep, pref),
                resolve: function () {
                  return backend.animeonStream(item, voice, player, ep, pref);
                },
                launch: function (stream) {
                  launchAnimeon(item, voice, player, eps, index, stream, pref);
                }
              });
            })(eps[i], i);
          }
          updateFilter();
          draw(list);
        }), current(t, function (err) {
          showError(err);
        }));
      }

      /* ---------- DLE: сторінка → сезони → озвучки → серії ---------- */

      function loadDle(item, t) {
        backend.dleTitle(source, item.url).then(current(t, function (page) {
          if (!page.poster) page.poster = item.poster;
          if (!page.title) page.title = item.title;
          if (!page.tree || !page.tree.length) {
            showEmpty(page.title, 'На сторінці не знайдено плеєрів.', ['source', 'query']);
            return;
          }
          var c = sourceChoice();
          var w = watched();
          var wantSeason = c.season;
          if (w && w.source === source.id && w.season) wantSeason = w.season;
          view.dle = page;
          view.playerPref = c.player || '';
          view.seasonIdx = 0;
          var s;
          for (s = 0; s < page.tree.length; s++) if (wantSeason !== undefined && page.tree[s].season === wantSeason) view.seasonIdx = s;
          var season = page.tree[view.seasonIdx];
          view.voiceIdx = indexByName(season.voices, c.voice);
          view.offset = 0;
          if (w && w.source === source.id && w.episode && season.voices[view.voiceIdx] && season.voices[view.voiceIdx].name === w.voice) {
            var eps = season.voices[view.voiceIdx].episodes;
            var e;
            for (e = 0; e < eps.length; e++) if (Number(eps[e].episode) === Number(w.episode)) view.offset = Math.floor(e / 100) * 100;
          }
          drawDle(t);
        }), current(t, function (err) {
          showError(err, err && err.geo && source.login ? ' Для UAFlix можна вказати cookie входу в налаштуваннях.' : '');
        }));
      }

      /* Назви, тривалість і кадри серій з TMDB — лише для серіалів TMDB зі справжніми сезонами. */
      function tmdbSeason(num) {
        return new Promise(function (resolve) {
          if (!num || serial !== true || source.anime || typeof movie.id !== 'number') return resolve(null);
          if (movie.source && movie.source !== 'tmdb' && movie.source !== 'cub') return resolve(null);
          if (tmdbSeasons.hasOwnProperty(num)) return resolve(tmdbSeasons[num]);
          var api = Lampa.Api && Lampa.Api.sources && Lampa.Api.sources.tmdb;
          if (!api || !api.get) return resolve(null);
          var done = false;
          var timer = setTimeout(function () {
            if (done) return;
            done = true;
            resolve(null);
          }, 6000);
          function finish(map) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            tmdbSeasons[num] = map;
            resolve(map);
          }
          try {
            api.get('tv/' + movie.id + '/season/' + num, {}, function (data) {
              var map = {};
              var list = data && data.episodes ? data.episodes : [];
              var i;
              for (i = 0; i < list.length; i++) map[list[i].episode_number] = list[i];
              finish(map);
            }, function () {
              finish(null);
            });
          } catch (e) {
            finish(null);
          }
        });
      }

      function drawDle(t) {
        var src = source;
        var pref = view.playerPref;
        var page = view.dle;
        var season = page.tree[view.seasonIdx] || page.tree[0];
        updateFilter();
        if (isFilmSeason(season)) {
          var films = [];
          var f;
          for (f = 0; f < season.voices.length; f++) {
            (function (voice) {
              films.push({
                title: page.title || title,
                number: 0,
                season: 0,
                episode: 0,
                voice: voice.name,
                image: movie.backdrop_path ? tmdbImage(movie.backdrop_path) : page.poster,
                time: movie.runtime ? secondsToTime(movie.runtime * 60) : '',
                info: [voice.name],
                player: (orderedEpisode(voice.episodes[0], pref).sources[0] || {}).player || voice.players[0] || '',
                quality: page.year || '',
                hash: timelineHash(page, season, voice.episodes[0]),
                key: dleKey(src, page, season, voice, voice.episodes[0], pref),
                resolve: function () {
                  return backend.dleStream(src, page, orderedEpisode(voice.episodes[0], pref));
                },
                launch: function (stream) {
                  launchDle(src, page, season, voice, voice.episodes, 0, stream, pref);
                }
              });
            })(season.voices[f]);
          }
          draw(films);
          return;
        }
        var voice = season.voices[view.voiceIdx] || season.voices[0];
        var offset = view.offset || 0;
        var slice = voice.episodes.slice(offset, offset + 100);
        loading(true);
        tmdbSeason(season.season).then(current(t, function (map) {
          var list = [];
          var i;
          for (i = 0; i < slice.length; i++) {
            (function (ep, index) {
              var te = map && ep.episode ? map[ep.episode] : null;
              var n = ep.episode || index + 1;
              list.push({
                title: te && te.name ? te.name : ep.title,
                number: n,
                season: season.season || 0,
                episode: ep.episode || 0,
                voice: voice.name,
                image: ep.poster || (te && te.still_path ? tmdbImage(te.still_path) : ''),
                time: te && te.runtime ? secondsToTime(te.runtime * 60) : '',
                rate: te && te.vote_average ? parseFloat(te.vote_average).toFixed(1) : '',
                info: [voice.name],
                player: (orderedEpisode(ep, pref).sources[0] || {}).player || '',
                hash: timelineHash(page, season, ep),
                key: dleKey(src, page, season, voice, ep, pref),
                resolve: function () {
                  return backend.dleStream(src, page, orderedEpisode(ep, pref));
                },
                launch: function (stream) {
                  launchDle(src, page, season, voice, voice.episodes, index, stream, pref);
                }
              });
            })(slice[i], offset + i);
          }
          draw(list);
        }));
      }

      /* ---------- Відрисовка карток online-prestige ---------- */

      function timelineView(hash) {
        if (!hash || !Lampa.Timeline || !Lampa.Timeline.view) return null;
        try {
          return Lampa.Timeline.view(hash);
        } catch (e) {
          return null;
        }
      }

      function viewedIcon() {
        try {
          if (Lampa.Template && Lampa.Template.get) {
            var s = Lampa.Template.get('icon_viewed', {}, true);
            if (typeof s === 'string' && s) return s;
          }
        } catch (e) {}
        return '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 12.5l5 5L20 6.5" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      }

      function card(entry) {
        var tl = timelineView(entry.hash);
        var time = entry.time || (tl && tl.duration ? secondsToTime(tl.duration) : '');
        var info = [];
        if (entry.rate) info.push(tpl('uas_prestige_rate', { rate: esc(entry.rate) }).prop('outerHTML') || '');
        var i;
        for (i = 0; i < entry.info.length; i++) if (entry.info[i]) info.push('<span>' + esc(entry.info[i]) + '</span>');
        if (entry.player) info.push('<span class="uas_player">' + esc(entry.player) + '</span>');
        var el = tpl('uas_prestige_full', {
          title: esc(entry.title),
          time: esc(time),
          info: info.join('<span class="online-prestige-split">●</span>'),
          quality: esc(entry.quality || '')
        });
        var image = el.find('.online-prestige__img');
        var loader = el.find('.online-prestige__loader');
        function number() {
          if (!entry.number) return;
          image.append($jq('<div class="online-prestige__episode-number"></div>').text(entry.number < 10 ? '0' + entry.number : String(entry.number)));
        }
        var img = el.find('img')[0];
        if (entry.image && img) {
          img.onload = function () {
            image.addClass('online-prestige__img--loaded');
            loader.remove();
            number();
          };
          img.onerror = function () {
            loader.remove();
            number();
          };
          img.src = entry.image;
          images.push(img);
        } else {
          loader.remove();
          number();
        }
        if (tl && Lampa.Timeline.render) {
          try {
            el.find('.online-prestige__timeline').append(Lampa.Timeline.render(tl));
          } catch (e) {}
        }
        if (tl && Number(tl.percent) >= 90) image.append('<div class="online-prestige__viewed">' + viewedIcon() + '</div>');
        entry.el = el;
        if (entry.key) el.attr('data-uas-key', entry.key);
        if (entry.key && streamCache.get(entry.key)) {
          markActual(entry, streamCache.get(entry.key));
          if (needsGesture()) markReady(entry);
        }
        el.on('hover:enter', function () {
          enter(entry);
        });
        bindFocus(el);
        /* Пульт ТВ: фокус на картці — готуємо її потік заздалегідь. */
        el.on('hover:focus', function () {
          prefetch(entry, true);
        });
        return el;
      }

      /* ---------- Потоки: префетч і запуск у межах жесту ---------- */

      var prefetchQueue = [];
      var prefetchBusy = 0;

      /* Мета-рядок картки: плеєр, який фактично дав потік. */
      function markActual(entry, stream) {
        var name = streamPlayer(stream);
        if (!entry || !entry.el || !name || stream.external) return;
        entry.el.find('.uas_player').text(name);
      }

      function markReady(entry) {
        if (!entry || !entry.el || entry.el.hasClass('uas_ready')) return;
        entry.el.addClass('uas_ready');
        entry.el.find('.online-prestige__quality').append('<span class="uas_ready__badge">Готово ▶</span>');
      }

      /* Тихо в фоні, не більше двох одночасно; черга скидається при зміні списку. */
      function prefetch(job, urgent) {
        if (destroyed || !job || !job.key || !job.resolve) return;
        if (streamCache.get(job.key) || streamPending[job.key]) return;
        var i;
        for (i = 0; i < prefetchQueue.length; i++) {
          if (prefetchQueue[i].key === job.key) {
            if (!urgent) return;
            prefetchQueue.splice(i, 1);
            break;
          }
        }
        if (urgent) prefetchQueue.unshift(job);
        else prefetchQueue.push(job);
        pumpPrefetch();
      }

      function pumpPrefetch() {
        while (!destroyed && prefetchBusy < 2 && prefetchQueue.length) {
          var job = prefetchQueue.shift();
          if (streamCache.get(job.key) || streamPending[job.key]) continue;
          prefetchBusy++;
          (function (job) {
            fetchStream(job.key, job.resolve).then(function (stream) {
              if (destroyed) return;
              markActual(job, stream);
              if (needsGesture()) markReady(job);
            }, function (err) {
              debug('префетч', err && err.message);
            }).then(function () {
              prefetchBusy--;
              pumpPrefetch();
            });
          })(job);
        }
      }

      /* Після відмалювання: серія з «Продовжити», далі перші три; для фільму — усі озвучки (до 8). */
      function schedulePrefetch(list, w) {
        var i;
        for (i = 0; i < list.length; i++) if (sameEntry(w, list[i])) prefetch(list[i]);
        var film = list.length && !list[0].number;
        var limit = Math.min(list.length, film ? 8 : 3);
        for (i = 0; i < limit; i++) prefetch(list[i]);
      }

      function loadStart() {
        if (Lampa.Loading && Lampa.Loading.start) Lampa.Loading.start();
      }

      function loadStop() {
        if (Lampa.Loading && Lampa.Loading.stop) Lampa.Loading.stop();
      }

      /* Потік у кэші — плеєр запускається синхронно, у тому ж обробнику натискання.
         Немає — резолвимо; на iOS після резолву просимо натиснути ще раз, бо жест уже минув. */
      function startEntry(entry) {
        var hit = streamCache.get(entry.key);
        if (hit) {
          markActual(entry, hit);
          entry.launch(hit);
          return;
        }
        if (entry.waiting) return;
        entry.waiting = true;
        loadStart();
        fetchStream(entry.key, entry.resolve).then(alive(function (stream) {
          entry.waiting = false;
          loadStop();
          markActual(entry, stream);
          if (needsGesture()) {
            markReady(entry);
            noty('Відео готове — натисніть ще раз');
            return;
          }
          entry.launch(stream);
        }), alive(function (err) {
          entry.waiting = false;
          loadStop();
          noty(failText(err));
        }));
      }

      function enter(entry) {
        try {
          if (movie.id && Lampa.Favorite && Lampa.Favorite.add) Lampa.Favorite.add('history', movie, 100);
        } catch (e) {}
        saveChoice({ source: source.id });
        var patch = { voice: entry.voice };
        if (view.results) patch.result = itemKey(view.results[view.resultIdx]);
        if (view.dle) patch.season = (view.dle.tree[view.seasonIdx] || {}).season;
        saveSourceChoice(patch);
        setWatched({
          source: source.id,
          name: source.name,
          voice: entry.voice,
          season: entry.season,
          episode: entry.episode,
          film: !entry.number
        });
        startEntry(entry);
      }

      function sameEntry(w, entry) {
        if (!w || w.source !== source.id) return false;
        if (w.film) return !entry.number && entry.voice === w.voice;
        return !!entry.episode && Number(entry.episode) === Number(w.episode) && Number(entry.season || 0) === Number(w.season || 0);
      }

      function updateWatched() {
        var body = scroll.render().find('.online-prestige-watched__body');
        if (!body.length) return;
        body.empty();
        var w = watched();
        if (!w) {
          body.append($jq('<span></span>').text('Немає історії перегляду'));
          return;
        }
        var line = [w.name, w.voice, w.season ? 'Сезон ' + w.season : '', w.film ? 'Продовжити: фільм' : 'Продовжити: серія ' + w.episode];
        var i;
        for (i = 0; i < line.length; i++) if (line[i]) body.append($jq('<span></span>').text(line[i]));
      }

      function continueWatch() {
        var w = watched();
        if (!w) {
          noty('Історії перегляду ще немає');
          return;
        }
        var i;
        for (i = 0; i < entries.length; i++) {
          if (sameEntry(w, entries[i])) {
            enter(entries[i]);
            return;
          }
        }
        if (source && w.source !== source.id && changeSource(w.source)) {
          noty('Відкриваю ' + w.name);
          return;
        }
        noty(w.film ? 'Цієї озвучки немає в списку' : 'Серії ' + w.episode + ' немає в поточному списку');
      }

      function draw(list) {
        reset();
        entries = list;
        var head = tpl('uas_prestige_watched', {});
        head.on('hover:enter', continueWatch);
        bindFocus(head);
        scroll.append(head);
        updateWatched();
        var w = watched();
        var focus = null;
        var first = null;
        var i;
        for (i = 0; i < list.length; i++) {
          var el = card(list[i]);
          if (!first) first = el[0];
          if (!focus && sameEntry(w, list[i])) focus = el[0];
          scroll.append(el);
        }
        last = focus || first;
        loading(false);
        schedulePrefetch(list, w);
      }
      function bestListPlayer(players) {
        var list = players.slice().sort(function (a, b) {
          var d = (b.episodesCount || 0) - (a.episodesCount || 0);
          if (d) return d;
          return playerRank(a.name) - playerRank(b.name);
        });
        return list[0];
      }

      function voiceLabel(voice) {
        return voice.name + (voice.isSub ? ' · субтитри' : '');
      }
      /* Ключ кешу враховує порядок плеєрів (платформа + обраний), тож зміна вибору не бере старий потік. */
      function animeonKey(item, voice, ep, pref) {
        var order = orderPlayers(voice.players, pref, playerNameOf).map(playerNameOf).join('>');
        return ['animeon', client().host, item.id, voice.id, ep.episode || ep.id, order].join('|');
      }

      /* Комірка плейлиста: Lampa викликає url(call) по «наступна»; з кэшу — синхронно. */
      function playlistCell(name, hash, key, resolver) {
        var cell = { title: name };
        var tl = timelineView(hash);
        if (tl) cell.timeline = tl;
        function apply(stream) {
          var f = streamToFile(stream, name);
          cell.url = f.url;
          if (f.quality) cell.quality = f.quality;
          if (f.subtitles) cell.subtitles = f.subtitles;
          if (f.headers) cell.headers = f.headers;
        }
        cell.url = function (call) {
          var hit = streamCache.get(key);
          if (hit) {
            apply(hit);
            call();
            return;
          }
          fetchStream(key, resolver).then(function (stream) {
            apply(stream);
            call();
          }, function (err) {
            cell.url = '';
            noty(failText(err));
            call();
          });
        };
        return cell;
      }

      function openPlayer(file, playlist) {
        try {
          Lampa.Player.play(file);
          if (playlist.length > 1 && Lampa.Player.playlist) Lampa.Player.playlist(playlist);
        } catch (e) {
          noty('Не вдалося відкрити плеєр');
          debug(e);
        }
      }

      /* Синхронний запуск готового потоку AnimeON + плейлист серій + префетч наступної. */
      function launchAnimeon(item, voice, listPlayer, episodes, index, stream, pref) {
        var current = episodes[index];
        if (!current || !stream) return;
        fallbackNotice(pref, stream, !!findPlayer(voice, pref));
        if (stream.external) noty('Прямий потік не знайдено, відкриваю сторінку плеєра');
        var file = streamToFile(stream, item.title + (current.film ? '' : ' — Серія ' + current.episode) + ' · ' + voice.name);
        var tl = timelineView(animeonHash(item, current));
        if (tl) file.timeline = tl;
        var playlist = [];
        var i;
        for (i = 0; i < episodes.length; i++) {
          (function (ep, pos) {
            if (pos === index) {
              playlist.push(file);
              return;
            }
            playlist.push(playlistCell(item.title + ' — Серія ' + ep.episode, animeonHash(item, ep), animeonKey(item, voice, ep, pref), function () {
              return backend.animeonStream(item, voice, listPlayer, ep, pref);
            }));
          })(episodes[i], i);
        }
        openPlayer(file, playlist);
        var next = episodes[index + 1];
        if (next) {
          prefetch({
            key: animeonKey(item, voice, next, pref),
            resolve: function () {
              return backend.animeonStream(item, voice, listPlayer, next, pref);
            }
          });
        }
      }

      function timelineHash(page, season, ep) {
        var base = movie.original_title || movie.original_name || page.original || page.title;
        try {
          if (!Lampa.Utils || !Lampa.Utils.hash) return '';
          if (ep.episode) return Lampa.Utils.hash([season.season || 1, (season.season || 1) > 10 ? ':' : '', ep.episode, base].join(''));
          return Lampa.Utils.hash(base);
        } catch (e) {
          return '';
        }
      }

      /* CDN Ashdi віддає сегменти з Access-Control-Allow-Origin: https://ashdi.vip,
         тож у браузері й на iOS плеєр Lampa (hls.js або <video crossorigin>) їх не бере.
         Там ведемо HLS через вбудований проксі: він переписує плейлисти й віддає сегменти з CORS *.
         На Android нативний плеєр CORS не перевіряє — грає напряму. */
      /* Moon навпаки: CDN (*.mooncdn.*) за перевіркою Cloudflare пропускає справжній браузер
         і сам віддає CORS — у браузері й на iOS грає напряму. Нативний плеєр Android
         (okhttp/ExoPlayer) отримає 403, тож там Moon іде через вбудований проксі. */
      function playUrl(url) {
        url = String(url || '');
        if (!url || !builtinProxy() || !/\.m3u8(\?|$)/i.test(url)) return url;
        var host = hostOf(url);
        var ashdi = /(^|\.)ashdi\.vip$/i.test(host);
        var moon = /(^|\.)moon(anime|cdn)\.[a-z]+$/i.test(host);
        if (ashdi && !isAndroid()) return DEFAULT_PROXY + '?url=' + encodeURIComponent(url) + '&hls=1';
        if (moon && isAndroid()) return DEFAULT_PROXY + '?url=' + encodeURIComponent(url) + '&hls=1';
        return url;
      }

      function streamToFile(stream, name) {
        var file = { title: name, url: playUrl(stream.url) };
        if (stream.quality && typeof stream.quality === 'object') {
          var q = {};
          var qk;
          for (qk in stream.quality) if (stream.quality.hasOwnProperty(qk)) q[qk] = playUrl(stream.quality[qk]);
          file.quality = q;
        } else if (stream.quality) file.quality = stream.quality;
        if (stream.subtitles && stream.subtitles.length) file.subtitles = stream.subtitles;
        /* Referer потрібен лише нативному плеєру Android; у браузері й на iOS заголовок
           для відео не застосовується, а прямі m3u8 Ashdi/Moon віддають CORS *. */
        if (stream.referer && isAndroid()) file.headers = { Referer: stream.referer };
        return file;
      }

      function dleKey(src, page, season, voice, ep, pref) {
        var order = orderedEpisode(ep, pref).sources.map(sourcePlayerOf).join('>');
        return ['dle', src.id, page.url, season.season || 0, voice.name, ep.episode || ep.title, order].join('|');
      }

      /* Синхронний запуск готового потоку DLE + плейлист серій + префетч наступної. */
      function launchDle(src, page, season, voice, episodes, index, stream, pref) {
        var current = episodes[index];
        if (!current || !stream) return;
        fallbackNotice(pref, stream, episodeHasPlayer(current, pref));
        function nameOf(ep) {
          return page.title + (season.season ? ' · S' + season.season : '') + (ep.episode ? ' — Серія ' + ep.episode : '') + ' · ' + voice.name;
        }
        if (stream.external) noty('Прямий потік не знайдено, відкриваю сторінку плеєра');
        var file = streamToFile(stream, nameOf(current));
        var tl = timelineView(timelineHash(page, season, current));
        if (tl) file.timeline = tl;
        var playlist = [];
        var i;
        if (episodes.length > 1) {
          for (i = 0; i < episodes.length; i++) {
            (function (ep, pos) {
              if (pos === index) {
                playlist.push(file);
                return;
              }
              playlist.push(playlistCell(nameOf(ep), timelineHash(page, season, ep), dleKey(src, page, season, voice, ep, pref), function () {
                return backend.dleStream(src, page, orderedEpisode(ep, pref));
              }));
            })(episodes[i], i);
          }
        }
        openPlayer(file, playlist);
        var next = episodes[index + 1];
        if (next) {
          prefetch({
            key: dleKey(src, page, season, voice, next, pref),
            resolve: function () {
              return backend.dleStream(src, page, orderedEpisode(next, pref));
            }
          });
        }
      }

      /* ---------- Фільтр: вибір у Lampa.Select ---------- */

      function onFilterSelect(type, a, b) {
        if (type === 'sort') {
          closeSelect();
          if (!source || a.source !== source.id) changeSource(a.source);
          return;
        }
        if (type !== 'filter' || !a) return;
        if (a.stype === 'query') {
          closeSelect();
          askQuery();
          return;
        }
        if (!b) return;
        setTimeout(closeSelect, 10);
        var t;
        if (a.stype === 'result') {
          if (!view.results || b.index === view.resultIdx) return;
          view.resultIdx = b.index;
          saveSourceChoice({ result: itemKey(view.results[b.index]) });
          view = { results: view.results, resultIdx: b.index };
          t = ++token;
          reset();
          openItem(t);
          return;
        }
        if (view.dle) {
          var tree = view.dle.tree;
          if (a.stype === 'season') {
            var prev = (tree[view.seasonIdx] && tree[view.seasonIdx].voices[view.voiceIdx] || {}).name;
            view.seasonIdx = b.index;
            view.voiceIdx = indexByName(tree[b.index].voices, prev);
            view.offset = 0;
            saveSourceChoice({ season: tree[b.index].season });
          } else if (a.stype === 'voice') {
            view.voiceIdx = b.index;
            view.offset = 0;
            saveSourceChoice({ voice: tree[view.seasonIdx].voices[b.index].name });
          } else if (a.stype === 'page') {
            view.offset = b.index * 100;
          } else if (a.stype === 'player') {
            view.playerPref = b.player || '';
            saveSourceChoice({ player: view.playerPref });
          } else return;
          t = ++token;
          drawDle(t);
          return;
        }
        if (view.voices) {
          var item = view.results[view.resultIdx];
          if (a.stype === 'voice') {
            view.voiceIdx = b.index;
            view.page = 0;
            saveSourceChoice({ voice: view.voices[b.index].name });
          } else if (a.stype === 'page') {
            view.page = b.index;
          } else if (a.stype === 'player') {
            view.playerPref = b.player || '';
            view.page = 0;
            saveSourceChoice({ player: view.playerPref });
          } else return;
          t = ++token;
          if (view.film) drawAnimeonFilm(item);
          else loadAnimeonPage(item, t);
        }
      }

      /* ---------- Життєвий цикл компонента ---------- */

      this.create = function () {
        filter.onSelect = onFilterSelect;
        filter.onBack = function () {
          self.start();
        };
        filter.onSearch = function (value) {
          closeSelect();
          runQuery(value);
        };
        try {
          filter.render().find('.filter--sort span').text('Джерело');
          filter.render().find('.filter--filter span').text('Фільтр');
        } catch (e) {}
        files.render().addClass('uas_online');
        try {
          scroll.body().addClass('torrent-list');
        } catch (e2) {}
        files.appendHead(filter.render());
        files.appendFiles(scroll.render());
        try {
          scroll.minus(files.render().find('.explorer__files-head'));
        } catch (e3) {}
        refreshSort();
        filter.set('filter', [{ title: 'Інший запит', stype: 'query' }]);
        loading(true);
        begin();
        return this.render();
      };

      this.start = function () {
        try {
          if (Lampa.Activity.active && self.activity && Lampa.Activity.active().activity !== self.activity) return;
        } catch (e) {}
        try {
          if (Lampa.Background && Lampa.Background.immediately && Lampa.Utils && Lampa.Utils.cardImgBackgroundBlur) Lampa.Background.immediately(Lampa.Utils.cardImgBackgroundBlur(movie));
        } catch (e2) {}
        var nav = typeof Navigator !== 'undefined' ? Navigator : null;
        Lampa.Controller.add('content', {
          toggle: function () {
            Lampa.Controller.collectionSet(scroll.render(), files.render());
            Lampa.Controller.collectionFocus(last || false, scroll.render());
          },
          up: function () {
            if (nav && nav.canmove('up')) nav.move('up');
            else Lampa.Controller.toggle('head');
          },
          down: function () {
            if (nav) nav.move('down');
          },
          right: function () {
            if (nav && nav.canmove('right')) nav.move('right');
            else filter.show('Фільтр', 'filter');
          },
          left: function () {
            if (nav && nav.canmove('left')) nav.move('left');
            else Lampa.Controller.toggle('menu');
          },
          back: self.back
        });
        Lampa.Controller.toggle('content');
      };

      this.back = function () {
        Lampa.Activity.backward();
      };

      this.pause = function () {};
      this.stop = function () {};
      this.render = function () {
        return files.render();
      };
      this.destroy = function () {
        destroyed = true;
        token++;
        prefetchQueue = [];
        clearImages();
        try { if (filter.destroy) filter.destroy(); } catch (e) {}
        try { files.destroy(); } catch (e2) {}
        try { scroll.destroy(); } catch (e3) {}
      };
    }

    function boot() {
      if (root.Lampa.ua_sources_started) return;
      root.Lampa.ua_sources_started = true;
      if (!$jq('#uas_style').length) $jq('body').append($jq(CSS));
      if (Lampa.Template && Lampa.Template.add) {
        var name;
        for (name in TPL) if (TPL.hasOwnProperty(name)) Lampa.Template.add(name, TPL[name]);
      }
      Lampa.Component.add('ua_sources', SourcesComponent);
      addSettings();
      Lampa.Listener.follow('full', function (e) {
        if (e.type === 'complite') addButton(e);
      });
      debug('старт', VERSION);
    }

    if (root.appready) boot();
    else Lampa.Listener.follow('app', function (e) {
      if (e.type === 'ready') boot();
    });
  }

  install();
})(typeof window !== 'undefined' ? window : typeof global !== 'undefined' ? global : this);
