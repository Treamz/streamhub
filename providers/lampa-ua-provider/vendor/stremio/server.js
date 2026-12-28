/* Аддон Stremio (і Nuvio) «Українські джерела».
   Той самий рушій, що й у плагіні Lampa: online.js підключається через require,
   логіка пошуку й резолву тут не дублюється. Node ≥ 20, без npm-залежностей.

   Маршрути:
     /manifest.json, /{config}/manifest.json   — маніфест (config = увімкнені джерела й no-<каталог>)
     /catalog/{type}/{id}[/{extra}].json        — рядки AnimeON: нові серії, популярне, онгоїнги, найкраще, фільми, пошук
     /meta/{type}/animeon:{id}.json             — картка тайтлу AnimeON із серіями (animeon-catalog.js)
     /stream/{type}/{id}.json                   — список озвучок/плеєрів (без резолву потоків); id: tt…, kitsu:…, animeon:…
     /play/{token}                              — резолв одного потоку при відкритті → 302 на m3u8
     /configure                                 — сторінка вибору джерел
     /health                                    — перевірка живості

   Змінні середовища:
     PORT (7010), PUBLIC_URL (адреса для посилань /play), TMDB_API_KEY (необов'язково:
     ключ v3 або токен v4), HLS_PROXY (HLS-проксі для Moon), STREAM_TIMEOUT_MS (8000),
     UA_PROXY_URL (необов'язково: HTTP-проксі з українським IP для UASerials/UAKino/HDVB, egress.js). */
'use strict';

var http = require('http');
var path = require('path');
var fs = require('fs');

/* Локальний stremio/.env (у .gitignore) для тестів; у Docker змінні дає env_file. */
(function loadEnv() {
  var file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach(function (line) {
    var m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  });
})();

/* Український вихід для UASerials/UAKino/HDVB (UA_PROXY_URL у .env; без нього — усе напряму). */
var egress = require('./egress');
egress.install(process.env.UA_PROXY_URL);

var ua = require(process.env.UA_ONLINE_JS || path.join(__dirname, '..', 'online.js'));
var animeonCatalog = require('./animeon-catalog');

var PORT = Number(process.env.PORT) || 7010;
var PUBLIC_URL = String(process.env.PUBLIC_URL || '').replace(/\/+$/, '');
var TMDB_KEY = String(process.env.TMDB_API_KEY || '').trim();
var HLS_PROXY = process.env.HLS_PROXY || 'https://lampa-ua-proxy.treamz.me/';
var STREAM_TIMEOUT = Number(process.env.STREAM_TIMEOUT_MS) || 8000;
var ITEM_TIMEOUT = 5000;
var META_TTL = 12 * 3600 * 1000;
var SOURCE_TTL = 30 * 60 * 1000;
var PLAY_TTL = 20 * 60 * 1000;
var HTTP_UA = 'UaSourcesStremioAddon/1.0';
var ANIMEON_HOST = 'https://animeon.club';
var PLAYER_ORDER = ['Ashdi', 'Moon', 'Fenix'];
var LAZY_KINDS = { ashdi: 1, moon: 1, fenix: 1, direct: 1 };

var SOURCES = ua.SOURCES.map(function (s) {
  return { id: s.id, name: s.name, engine: s.engine, anime: !!s.anime, geo: !!s.geo, descr: s.descr || '' };
});
var SOURCE_IDS = SOURCES.map(function (s) { return s.id; });

/* ---------- Кеш у пам'яті з TTL (зберігає проміси, помилки не кешує) ---------- */

var store = new Map();
var STORE_MAX = 3000;

function memo(key, ttl, fn) {
  var hit = store.get(key);
  if (hit && Date.now() - hit.t < hit.ttl) return hit.p;
  var p;
  try {
    p = Promise.resolve(fn());
  } catch (e) {
    p = Promise.reject(e);
  }
  store.set(key, { t: Date.now(), ttl: ttl, p: p });
  if (store.size > STORE_MAX) {
    var drop = store.size - STORE_MAX;
    var it = store.keys();
    while (drop-- > 0) store.delete(it.next().value);
  }
  p.then(null, function () {
    var cur = store.get(key);
    if (cur && cur.p === p) store.delete(key);
  });
  return p;
}

function withTimeout(promise, ms, fallback) {
  return new Promise(function (resolve) {
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      resolve(fallback);
    }, Math.max(0, ms));
    promise.then(function (v) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    }, function () {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(fallback);
    });
  });
}

function getJson(url, opts) {
  opts = opts || {};
  var headers = Object.assign({ 'User-Agent': HTTP_UA, 'Accept': 'application/json' }, opts.headers || {});
  return fetch(url, { headers: headers, signal: AbortSignal.timeout(opts.timeout || 6000) }).then(function (r) {
    if (!r.ok) {
      var e = new Error('HTTP ' + r.status + ' ' + url.split('?')[0]);
      e.status = r.status;
      throw e;
    }
    return r.json();
  });
}

/* ---------- Токени /play: base64url від JSON ---------- */

function encodeToken(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function decodeToken(s) {
  try {
    return JSON.parse(Buffer.from(String(s || ''), 'base64url').toString('utf8'));
  } catch (e) {
    return null;
  }
}

function shortHash(s) {
  var h = 0;
  var i;
  s = String(s || '');
  for (i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/* ---------- Конфігурація з URL: «animeon,uafilm,kinotron,no-top» ----------
   Id джерел — увімкнені джерела (немає жодного — усі); no-<ключ> — вимкнений каталог AnimeON. */

function configTokens(seg) {
  var raw = '';
  try {
    raw = decodeURIComponent(String(seg || ''));
  } catch (e) {
    raw = String(seg || '');
  }
  return raw.split(/[,|\s]+/).map(function (x) { return x.trim().toLowerCase(); }).filter(Boolean);
}

function parseConfig(seg) {
  var list = configTokens(seg).filter(function (x) {
    return SOURCE_IDS.indexOf(x) >= 0;
  });
  return list.length ? list : SOURCE_IDS.slice();
}

function disabledCatalogs(seg) {
  return configTokens(seg).filter(function (x) {
    return x.indexOf('no-') === 0 && animeonCatalog.KEYS.indexOf(x.slice(3)) >= 0;
  }).map(function (x) { return x.slice(3); });
}

/* ---------- Назви й номери: TMDB → (фолбек) Cinemeta + Вікідані; Kitsu ---------- */

function parseId(type, id) {
  var parts = String(id || '').split(':');
  if (parts[0] === 'kitsu') {
    return { kind: 'kitsu', id: parts[1], season: 1, episode: parts[2] ? Number(parts[2]) : 0, type: type };
  }
  if (parts[0] === 'animeon') {
    if (!/^\d+$/.test(parts[1] || '')) return null;
    return { kind: 'animeon', id: parts[1], season: parts[2] ? 1 : 0, episode: parts[2] ? Number(parts[2]) || 1 : 0, type: type };
  }
  if (!/^tt\d+$/.test(parts[0])) return null;
  return { kind: 'imdb', id: parts[0], season: parts[1] ? Number(parts[1]) : 0, episode: parts[2] ? Number(parts[2]) : 0, type: type };
}

function yearOf(s) {
  var m = String(s || '').match(/(19|20)\d{2}/);
  return m ? m[0] : '';
}

function tmdbGet(p) {
  var v4 = TMDB_KEY.length > 40;
  var url = 'https://api.themoviedb.org/3' + p + (v4 ? '' : (p.indexOf('?') >= 0 ? '&' : '?') + 'api_key=' + encodeURIComponent(TMDB_KEY));
  return getJson(url, { headers: v4 ? { Authorization: 'Bearer ' + TMDB_KEY } : {}, timeout: 5000 });
}

function tmdbMeta(ref) {
  var serial = ref.type !== 'movie';
  return tmdbGet('/find/' + ref.id + '?external_source=imdb_id').then(function (found) {
    var tv = (found.tv_results || [])[0];
    var mv = (found.movie_results || [])[0];
    var hit = serial ? (tv || mv) : (mv || tv);
    if (!hit) throw new Error('TMDB: не знайдено ' + ref.id);
    var kind = hit === tv ? 'tv' : 'movie';
    return tmdbGet('/' + kind + '/' + hit.id + '?language=uk-UA&append_to_response=translations,alternative_titles').then(function (json) {
      var uk = [];
      var base = [];
      function push(list, t) {
        t = String(t || '').trim();
        if (t && list.indexOf(t) < 0) list.push(t);
      }
      var tr = json.translations && json.translations.translations || [];
      var i;
      for (i = 0; i < tr.length; i++) if (tr[i].iso_639_1 === 'uk' && tr[i].data) push(uk, tr[i].data.title || tr[i].data.name);
      if (/[іїєґ]/i.test(json.title || json.name || '') || (uk.length && (json.title || json.name) === uk[0])) push(uk, json.title || json.name);
      for (i = 0; i < tr.length; i++) if (tr[i].iso_639_1 === 'en' && tr[i].data) push(base, tr[i].data.title || tr[i].data.name);
      push(base, json.original_title || json.original_name);
      var alt = json.alternative_titles ? (json.alternative_titles.titles || json.alternative_titles.results || []) : [];
      for (i = 0; i < alt.length; i++) if (alt[i].iso_3166_1 === 'UA') push(uk, alt[i].title);
      /* Абсолютний номер: сума серій попередніх сезонів (спецвипуски, сезон 0, не рахуємо). */
      var absolute = ref.episode;
      if (kind === 'tv' && ref.season > 1) {
        var seasons = json.seasons || [];
        var sum = 0;
        for (i = 0; i < seasons.length; i++) {
          if (seasons[i].season_number >= 1 && seasons[i].season_number < ref.season) sum += seasons[i].episode_count || 0;
        }
        absolute = sum + ref.episode;
      }
      return {
        serial: kind === 'tv',
        year: yearOf(json.release_date || json.first_air_date),
        uk: uk,
        base: base,
        absolute: absolute,
        via: 'tmdb'
      };
    });
  });
}

/* Українська назва з Вікіданих за IMDb id (без ключа, короткий таймаут). */
function wikidataUk(imdb) {
  var q = 'SELECT ?l WHERE { ?i wdt:P345 "' + imdb + '" . ?i rdfs:label ?l . FILTER(lang(?l) = "uk") } LIMIT 3';
  return getJson('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), {
    headers: { Accept: 'application/sparql-results+json' },
    timeout: 3000
  }).then(function (data) {
    var rows = data && data.results && data.results.bindings || [];
    return rows.map(function (r) { return r.l && r.l.value; }).filter(Boolean);
  }, function () {
    return [];
  });
}

function cinemetaMeta(ref) {
  var type = ref.type === 'movie' ? 'movie' : 'series';
  var cm = getJson('https://v3-cinemeta.strem.io/meta/' + type + '/' + ref.id + '.json', { timeout: 5000 });
  return Promise.all([cm, wikidataUk(ref.id)]).then(function (got) {
    var meta = got[0] && got[0].meta || {};
    if (!meta.name && !got[1].length) throw new Error('Cinemeta: не знайдено ' + ref.id);
    var absolute = ref.episode;
    if (type === 'series' && ref.season > 1) {
      var seen = {};
      (meta.videos || []).forEach(function (v) {
        if (v.season >= 1 && v.season < ref.season) seen[v.season + ':' + v.episode] = 1;
      });
      absolute = Object.keys(seen).length + ref.episode;
    }
    return {
      serial: type === 'series',
      year: yearOf(meta.year || meta.releaseInfo || meta.released),
      uk: got[1],
      base: meta.name ? [meta.name] : [],
      absolute: absolute,
      via: 'cinemeta'
    };
  });
}

function kitsuMeta(ref) {
  function load(host) {
    return getJson(host + '/api/edge/anime/' + encodeURIComponent(ref.id), { headers: { Accept: 'application/vnd.api+json' }, timeout: 5000 });
  }
  return load('https://kitsu.io').then(null, function () {
    return load('https://kitsu.app');
  }).then(function (json) {
    var a = json && json.data && json.data.attributes || {};
    var t = a.titles || {};
    var base = [];
    [t.en, t.en_us, a.canonicalTitle, t.en_jp].concat(a.abbreviatedTitles || []).forEach(function (x) {
      x = String(x || '').trim();
      if (x && base.indexOf(x) < 0) base.push(x);
    });
    return {
      serial: a.subtype ? a.subtype !== 'movie' : ref.type !== 'movie',
      year: yearOf(a.startDate),
      uk: [],
      base: base,
      absolute: ref.episode || 1,
      via: 'kitsu'
    };
  });
}

function getMeta(ref) {
  var key = 'meta:' + ref.kind + ':' + ref.id + ':' + ref.season + ':' + ref.episode + ':' + ref.type;
  return memo(key, META_TTL, function () {
    var job;
    if (ref.kind === 'kitsu') job = kitsuMeta(ref);
    else if (TMDB_KEY) {
      /* TMDB — основне джерело; українську назву з Вікіданих додаємо поруч (у TMDB вона буває дивна). */
      job = Promise.all([tmdbMeta(ref), wikidataUk(ref.id)]).then(function (got) {
        got[1].forEach(function (t) {
          if (got[0].uk.indexOf(t) < 0) got[0].uk.push(t);
        });
        return got[0];
      }, function () {
        return cinemetaMeta(ref);
      });
    }
    else job = cinemetaMeta(ref);
    return job.then(function (m) {
      m.queries = ua.mergeQueries(m.uk, m.base);
      m.season = ref.season || (m.serial ? 1 : 0);
      m.episode = ref.episode || (m.serial ? 1 : 0);
      if (!m.serial) {
        m.season = 0;
        m.episode = 0;
      }
      return m;
    });
  });
}

/* ---------- Спільні клієнти рушія (свої кеші й cookie-jar на весь процес) ---------- */

var animeonClient = ua.createClient({ fetchText: ua.fetchText });
var catalog = animeonCatalog.createCatalog({ memo: memo, getJson: getJson, host: ANIMEON_HOST });
var dleClients = {};

function dleClient(id) {
  if (!dleClients[id]) dleClients[id] = ua.createDleClient(ua.sourceConfig(id), { jar: ua.createCookieJar() });
  return dleClients[id];
}

function hostName(u) {
  return (String(u || '').match(/^https?:\/\/([^\/:]+)/i) || [])[1] || '';
}

/* Гео-відмова джерела (сайт показав лише трейлер, 451/403): ще одна спроба через український
   вихід — хости джерела на годину йдуть через проксі, клієнт створюється заново, бо в кеші
   старого лежать сторінки «лише трейлер». Без UA_PROXY_URL — помилка як була. */
function withGeoRetry(sid, fn) {
  return fn().then(null, function (err) {
    if (!err || !(err.geo || err.status === 451 || err.status === 403)) throw err;
    var src = ua.sourceConfig(sid);
    var hosts = [dleClient(sid).host(), src.host].concat(src.mirrors || []).map(hostName);
    if (!egress.preferUa(hosts)) throw err;
    console.log('egress: ' + src.name + ' — гео-відмова напряму, повтор через український вихід');
    delete dleClients[sid];
    return fn();
  });
}

function playerRank(name) {
  var i = PLAYER_ORDER.indexOf(name);
  return i < 0 ? 9 : i;
}

/* Номер сезону в назві тайтлу: «… 2 сезон», «Season 3», «… 2», «… II». */
function seasonInTitle(title) {
  var t = String(title || '');
  var m = t.match(/(\d+)\s*(?:-?й\s*)?(?:сезон|season)/i) || t.match(/(?:сезон|season|part|частина)\s*(\d+)/i) || t.match(/\s(\d{1,2})$/);
  if (m) return Number(m[1]);
  var r = t.match(/\s(II|III|IV|V|VI)$/);
  if (r) return { II: 2, III: 3, IV: 4, V: 5, VI: 6 }[r[1]];
  return 0;
}

/* ---------- AnimeON: пошук → озвучки → плеєри (серії шукаємо вже в /play) ---------- */

function animeonStreams(meta) {
  return ua.searchAll(animeonClient, meta.queries, meta.year).then(function (ranked) {
    var list = ranked.filter(function (x) { return x.score >= 50 && x.status !== 'anons'; });
    if (!list.length) return [];
    var top = list[0];
    var pick = top;
    var ep = meta.serial ? meta.episode : 1;
    if (meta.serial) {
      /* Окремі сезони на AnimeON — окремі тайтли («Атака титанів - 2 сезон») з нижчою оцінкою,
         тому для сезону > 1 шукаємо серед усіх релевантних, а не лише біля першого. */
      var close = list.filter(function (x) { return meta.season > 1 ? x.score >= 60 : x.score >= top.score - 12; });
      var bySeason = null;
      close.forEach(function (x) {
        if (bySeason) return;
        var s = seasonInTitle(x.titleUa) || seasonInTitle(x.titleEn) || seasonInTitle(x.title);
        if (meta.season > 1 ? s === meta.season : s <= 1) bySeason = x;
      });
      if (bySeason) pick = bySeason;
      else if (meta.season > 1) ep = meta.absolute;
    }
    return animeonEntries(pick, ep, meta.serial);
  });
}

/* Озвучки × плеєри тайтлу AnimeON для серії ep (фільм — ep 1, serial false). Спільне для tt/kitsu й animeon:. */
function animeonEntries(pick, ep, serial) {
  return animeonClient.translations(pick.id).then(function (voices) {
    var out = [];
    voices.forEach(function (v, vi) {
      v.players.forEach(function (p) {
        if (p.episodesCount && p.episodesCount < ep && serial) return;
        out.push({
          source: 'animeon',
          sourceName: 'AnimeON',
          voice: v.name + (v.isSub ? ' (субтитри)' : ''),
          player: p.name,
          order: vi,
          episode: serial ? ep : 0,
          title: pick.title,
          quality: p.name === 'Moon' ? 'до 1080p' : '',
          token: { s: 'animeon', a: pick.id, p: p.id, t: v.id, e: ep, n: p.name, v: v.name }
        });
      });
    });
    return out;
  });
}

/* Потоки для id з каталогу AnimeON: тайтл відомий, пошук не потрібен. */
function animeonIdEntries(ref) {
  var key = 'src:animeon:id:' + ref.id + ':' + ref.episode;
  return memo(key, SOURCE_TTL, function () {
    var title = withTimeout(catalog.details(ref.id).then(function (a) {
      return { title: a.titleUa || a.titleEn || '', serial: a.type !== 'movie' };
    }), 3000, null);
    return title.then(function (t) {
      /* Без серії в id — фільм (або тайтл з однією серією): перша серія без номера в описі. */
      var serial = ref.episode > 0 && (!t || t.serial);
      return animeonEntries({ id: ref.id, title: t ? t.title : '' }, ref.episode || 1, serial);
    });
  });
}

function findAnimeonEpisode(animeId, playerId, translationId, ep) {
  function scan(skip) {
    return animeonClient.episodes(animeId, playerId, translationId, Math.max(0, skip), 10).then(function (page) {
      var hit = null;
      page.episodes.forEach(function (x) {
        if (!hit && Number(x.episode) === Number(ep)) hit = x;
      });
      return { hit: hit, page: page };
    });
  }
  return scan(ep - 3).then(function (r) {
    if (r.hit) return r.hit;
    return scan(0).then(function (r0) {
      if (r0.hit) return r0.hit;
      var first = Number(r0.page.first) || 1;
      if (r0.page.total === 1 && r0.page.episodes[0]) return r0.page.episodes[0];
      return scan(ep - first - 3).then(function (r2) {
        if (r2.hit) return r2.hit;
        /* Фільм у Ashdi/Moon: єдина серія з номером 0, видно лише з fromStart. */
        return animeonClient.episodes(animeId, playerId, translationId, 0, 10, true).then(function (p0) {
          if (p0.episodes.length === 1 && Number(p0.total) <= 1) return p0.episodes[0];
          var hit = null;
          p0.episodes.forEach(function (x) {
            if (!hit && Number(x.episode) === Number(ep)) hit = x;
          });
          if (hit) return hit;
          throw new Error('серію ' + ep + ' не знайдено');
        });
      });
    });
  });
}

/* ---------- DLE-джерела: пошук → сторінка → дерево сезонів/озвучок/серій ---------- */

function pickDleCandidate(list, meta) {
  var top = list[0];
  if (!meta.serial) return { item: top, absolute: false };
  var close = list.filter(function (x) { return x.score >= top.score - 15; });
  var i;
  for (i = 0; i < close.length; i++) {
    var s = close[i].season || seasonInTitle(close[i].title);
    if (meta.season > 1 ? s === meta.season : s <= 1) return { item: close[i], absolute: false };
  }
  return { item: top, absolute: meta.season > 1 };
}

function episodesFromTree(page, meta, preferAbsolute) {
  var tree = page.tree || [];
  var picked = [];
  if (!meta.serial) {
    tree.forEach(function (season) {
      season.voices.forEach(function (v) {
        if (v.episodes[0]) picked.push({ voice: v.name, episode: v.episodes[0] });
      });
    });
    return picked;
  }
  var node = null;
  tree.forEach(function (s) {
    if (!node && s.season === meta.season) node = s;
  });
  var tries = [];
  if (node) tries.push({ node: node, ep: meta.episode });
  var real = tree.filter(function (s) { return s.season; });
  var single = real.length === 1 ? real[0] : (tree.length === 1 ? tree[0] : null);
  if (single && single !== node) {
    if (preferAbsolute || meta.season > 1) tries.push({ node: single, ep: meta.absolute });
    if (meta.season <= 1 || !preferAbsolute) tries.push({ node: single, ep: meta.episode });
  }
  if (node && meta.absolute !== meta.episode) tries.push({ node: node, ep: meta.absolute });
  var i;
  for (i = 0; i < tries.length && !picked.length; i++) {
    (function (t) {
      t.node.voices.forEach(function (v) {
        var hit = null;
        v.episodes.forEach(function (e) {
          if (!hit && Number(e.episode) === Number(t.ep)) hit = e;
        });
        if (hit) picked.push({ voice: v.name, episode: hit });
      });
    })(tries[i]);
  }
  return picked;
}

function itemToken(sourceId, pageUrl, it, resolved) {
  var i = { season: it.season || 0, episode: it.episode || 0, voice: it.voice || '' };
  if (it.page) i.page = it.page;
  if (it.file) i.file = it.file;
  var st = resolved || it.stream;
  if (st && st.url) {
    i.su = st.url;
    if (st.referer) i.sr = st.referer;
    if (st.player) i.sp = st.player;
  }
  return { s: sourceId, u: pageUrl, i: i };
}

function qualityLabel(stream) {
  if (!stream || !stream.quality) return '';
  var keys = Object.keys(stream.quality).filter(function (k) { return /\d/.test(k); });
  if (!keys.length) return '';
  keys.sort(function (a, b) { return (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0); });
  return keys.join('/');
}

function dleStreams(sourceId, meta) {
  var src = ua.sourceConfig(sourceId);
  var client = dleClient(sourceId);
  return client.searchAll(meta.queries, { year: meta.year, serial: meta.serial }).then(function (list) {
    list = list.filter(function (x) { return x.score >= 50; });
    if (!list.length) return [];
    var cand = pickDleCandidate(list, meta);
    return client.title(cand.item.url).then(function (page) {
      /* Інший тайтл з тією ж назвою (фільм-рімейк, ігровий серіал 2023 замість аніме 1999):
         рік не збігається більш ніж на рік — пропускаємо. Пізніші сезони серіалу не чіпаємо. */
      var py = Number(page.year || cand.item.year) || 0;
      var my = Number(meta.year) || 0;
      var later = meta.serial && (meta.season > 1 || (cand.item.season || page.season) > 1);
      if (py && my && Math.abs(py - my) > 1 && !later) return [];
      var picked = episodesFromTree(page, meta, cand.absolute);
      var jobs = [];
      picked.forEach(function (row, vi) {
        row.episode.sources.forEach(function (it) {
          var player = it.player || (it.stream && it.stream.player) || ua.playerName(it.file || page.url);
          var base = {
            source: sourceId,
            sourceName: src.name,
            voice: row.voice,
            player: player,
            order: vi,
            episode: meta.serial ? (row.episode.episode || meta.episode) : 0,
            title: page.title,
            quality: qualityLabel(it.stream)
          };
          var kind = it.file ? ua.playerKind(it.file) : '';
          if ((it.stream && it.stream.url) || (!it.page && LAZY_KINDS[kind])) {
            base.token = itemToken(sourceId, page.url, it);
            jobs.push(Promise.resolve(base));
            return;
          }
          if (!it.file && !it.page) return;
          /* Невідомий iframe-плеєр або окрема сторінка серії (UAFlix, часто лише з українського IP):
             резолвимо одразу й лишаємо лише прямі потоки. */
          jobs.push(withTimeout(client.resolveItem(it, page.url), ITEM_TIMEOUT, null).then(function (st) {
            if (!st || !st.url || st.external) return null;
            base.token = itemToken(sourceId, page.url, it, st);
            base.quality = base.quality || qualityLabel(st);
            return base;
          }));
        });
      });
      return Promise.all(jobs).then(function (rows) {
        return rows.filter(Boolean);
      });
    });
  });
}

/* ---------- /stream ---------- */

function sourceEntries(sourceId, ref, meta) {
  var key = 'src:' + sourceId + ':' + ref.kind + ':' + ref.id + ':' + meta.season + ':' + meta.episode + ':' + (meta.serial ? 's' : 'm');
  return memo(key, SOURCE_TTL, function () {
    var job = sourceId === 'animeon' ? animeonStreams(meta) : withGeoRetry(sourceId, function () {
      return dleStreams(sourceId, meta);
    });
    return job.then(null, function (err) {
      /* Гео-блок, що лишився й після українського виходу, або «нічого не знайдено» — пропускаємо й кешуємо порожнє;
         мережеві збої не кешуємо, щоб наступний запит спробував знову. */
      if (err && (err.geo || err.status === 404 || err.status === 451 || err.status === 403)) return [];
      throw err;
    });
  });
}

function toStremio(entry, base) {
  var parts = [];
  var voice = String(entry.voice || '');
  var tail = ' · ' + entry.player;
  if (voice.slice(-tail.length) === tail) voice = voice.slice(0, -tail.length);
  [entry.sourceName, voice, entry.player].forEach(function (p) {
    p = String(p || '').trim();
    if (p && parts.indexOf(p) < 0) parts.push(p);
  });
  var name = parts.join(' · ');
  var bits = [];
  if (entry.episode) bits.push('Серія ' + entry.episode);
  if (entry.quality) bits.push(entry.quality);
  if (entry.title) bits.push(entry.title);
  var descr = bits.join(' · ');
  var hints = {
    notWebReady: true,
    bingeGroup: 'ua-' + entry.source + '-' + shortHash(entry.voice + '|' + entry.player)
  };
  if (entry.player === 'Ashdi') hints.proxyHeaders = { request: { Referer: 'https://ashdi.vip/' } };
  return {
    name: name,
    title: name + (descr ? '\n' + descr : ''),
    description: descr,
    url: base + '/play/' + encodeToken(entry.token),
    behaviorHints: hints
  };
}

function handleStream(type, id, enabled, base) {
  var ref = parseId(type, id);
  if (!ref) return Promise.resolve({ streams: [] });
  var deadline = Date.now() + STREAM_TIMEOUT;
  var job;
  if (ref.kind === 'animeon') {
    /* Тайтл з каталогу AnimeON — лише його озвучки (джерело AnimeON, навіть якщо його вимкнено в списку). */
    job = withTimeout(animeonIdEntries(ref), STREAM_TIMEOUT, []).then(function (l) { return [l]; });
  } else {
    job = withTimeout(getMeta(ref), STREAM_TIMEOUT - 500, null).then(function (meta) {
      if (!meta || !meta.queries.length) return [];
      var srcs = enabled.filter(function (sid) {
        return !(ref.kind === 'kitsu' && !ua.sourceConfig(sid).anime && sid !== 'uaflix');
      });
      return Promise.all(srcs.map(function (sid) {
        return withTimeout(sourceEntries(sid, ref, meta), deadline - Date.now(), []);
      }));
    });
  }
  return job.then(function (lists) {
    var all = [];
    lists.forEach(function (l, si) {
      (l || []).forEach(function (e) {
        e.srcOrder = si;
        all.push(e);
      });
    });
    all.sort(function (a, b) {
      var pa = playerRank(a.player);
      var pb = playerRank(b.player);
      if (pa !== pb) return pa - pb;
      if (a.srcOrder !== b.srcOrder) return a.srcOrder - b.srcOrder;
      return a.order - b.order;
    });
    return {
      streams: all.map(function (e) { return toStremio(e, base); }),
      cacheMaxAge: all.length ? 1800 : 300
    };
  });
}

/* ---------- /play ---------- */

function resolveToken(tok) {
  if (tok.s === 'animeon') {
    return findAnimeonEpisode(tok.a, tok.p, tok.t, tok.e || 1).then(function (ep) {
      return animeonClient.episodeLink(ep.id);
    }).then(function (link) {
      return ua.resolveVideo(link.videoUrl, { fetchText: ua.fetchText, selection: link.selection, referer: ANIMEON_HOST + '/' });
    });
  }
  if (!ua.sourceConfig(tok.s) || !tok.i) return Promise.reject(new Error('невідоме джерело'));
  var it = tok.i;
  if (it.su) return Promise.resolve({ url: it.su, referer: it.sr || '', player: it.sp || ua.playerName(it.su) });
  return dleClient(tok.s).resolveItem({ season: it.season, episode: it.episode, voice: it.voice, file: it.file, page: it.page }, tok.u);
}

function finalUrl(stream) {
  var url = stream.url;
  var host = (url.match(/^https?:\/\/([^\/]+)/i) || [])[1] || '';
  /* CDN Moon (mooncdn.wtf) за перевіркою Cloudflare: нативний плеєр отримає 403,
     тож ведемо плейлист і сегменти через наш HLS-проксі. */
  if (stream.player === 'Moon' || /moonanime|mooncdn/i.test(host)) {
    return HLS_PROXY + (HLS_PROXY.indexOf('?') >= 0 ? '&' : '?') + 'url=' + encodeURIComponent(url) + '&hls=1';
  }
  return url;
}

function handlePlay(token) {
  var tok = decodeToken(token);
  if (!tok || !tok.s) return Promise.resolve({ status: 400, text: 'Неправильний токен' });
  return memo('play:' + token, PLAY_TTL, function () {
    return resolveToken(tok).then(function (stream) {
      if (!stream || !stream.url || stream.external) {
        var e = new Error((stream && stream.reason) || 'прямий потік не знайдено');
        e.status = 404;
        throw e;
      }
      return finalUrl(stream);
    });
  }).then(function (url) {
    return { status: 302, location: url };
  }, function (err) {
    return { status: err && err.status === 404 ? 404 : 502, text: 'Не вдалося отримати потік: ' + (err && err.message || err) };
  });
}

/* ================= JSON API для плагіна Lampa (/api/v1/*) =================
   Плагін у режимі «сервер» бере звідси те саме, що інакше збирає сам через проксі:
   результати пошуку, озвучки й серії AnimeON, сторінку DLE (дерево сезонів/озвучок/серій)
   і готовий потік. Форма даних — та, що повертає рушій online.js, тож UI плагіна не міняється.
   Відповідь завжди HTTP 200 з {ok:true,…} або {ok:false,error:{message,status,geo}}:
   будь-що інше (мережа, 5xx, не JSON) плагін вважає падінням сервера й іде локально. */

var API_SEARCH_TIMEOUT = 10000;
var API_TIMEOUT = 8000;
var API_ORDER = { android: ['Ashdi', 'Moon', 'Fenix'], browser: ['Moon', 'Ashdi', 'Fenix'] };

function apiError(message, status) {
  var e = new Error(message);
  e.status = status || 0;
  return e;
}

function errorJson(err) {
  return { ok: false, error: { message: String(err && err.message || err || 'Помилка'), status: err && err.status || 0, geo: !!(err && err.geo) } };
}

/* Проміс з дедлайном: після нього — помилка 408, а сама робота доходить у кеш. */
function deadline(promise, ms) {
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () {
      reject(apiError('Сервер не встиг за ' + Math.round(ms / 1000) + ' с, спробуйте ще раз', 408));
    }, ms);
    promise.then(function (v) {
      clearTimeout(timer);
      resolve(v);
    }, function (e) {
      clearTimeout(timer);
      reject(e);
    });
  });
}

/* Захист від SSRF: лише http(s) на публічні доменні імена, без localhost, IP і внутрішніх імен Docker. */
function safeUrl(u) {
  var url;
  try {
    url = new URL(String(u || ''));
  } catch (e) {
    return false;
  }
  if (!/^https?:$/.test(url.protocol)) return false;
  var h = url.hostname.toLowerCase();
  if (h.indexOf('.') < 0 || /^[\d.]+$/.test(h) || h.indexOf(':') >= 0 || /(^|\.)(localhost|local|internal|sslip\.io|nip\.io)$/.test(h)) return false;
  return true;
}

/* Назви з TMDB за id картки — у тому ж порядку, що tmdbTitles у плагіні. */
function tmdbTitlesById(kind, id) {
  if (!TMDB_KEY || !/^\d+$/.test(String(id)) || (kind !== 'tv' && kind !== 'movie')) return Promise.resolve([]);
  return memo('tmdbt:' + kind + ':' + id, META_TTL, function () {
    return tmdbGet('/' + kind + '/' + id + '?language=uk-UA&append_to_response=translations,alternative_titles').then(function (json) {
      var out = [];
      function push(t) {
        t = String(t || '').trim();
        if (t && out.indexOf(t) < 0) out.push(t);
      }
      push(json.title || json.name);
      var tr = json.translations && json.translations.translations || [];
      var i;
      for (i = 0; i < tr.length; i++) if (tr[i].iso_639_1 === 'uk' && tr[i].data) push(tr[i].data.title || tr[i].data.name);
      for (i = 0; i < tr.length; i++) if (tr[i].iso_639_1 === 'en' && tr[i].data) push(tr[i].data.title || tr[i].data.name);
      push(json.original_title || json.original_name);
      var alt = json.alternative_titles ? (json.alternative_titles.titles || json.alternative_titles.results || []) : [];
      for (i = 0; i < alt.length; i++) if (alt[i].iso_3166_1 === 'UA') push(alt[i].title);
      return out;
    });
  }).then(null, function () {
    return [];
  });
}

function boolParam(v) {
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return undefined;
}

/* GET /api/v1/search?sources=animeon,uafilm&tmdb=37854&kind=tv&title=…&original=…&year=1999&serial=1
   або ручний запит: &manual=1&q=… . Відповідь: {ok, queries, results:{id:{list}|{error}|{pending:true}}}.
   Джерела паралельно, ≤10 с: що не встигло — pending (плагін перепитає це джерело окремо,
   а сервер тим часом допрацює пошук у кеш). */
function apiSearch(p) {
  var ids = String(p.get('sources') || '').split(',').filter(function (id) { return SOURCE_IDS.indexOf(id) >= 0; });
  if (!ids.length) ids = SOURCE_IDS.slice();
  var manual = p.get('manual') === '1';
  var year = manual ? '' : String(p.get('year') || '').replace(/\D/g, '').slice(0, 4);
  var serial = boolParam(p.get('serial'));
  var started = Date.now();
  var base = manual ? [String(p.get('q') || '').trim()].filter(function (q) { return q.length >= 2; }) : ua.movieQueries({ title: p.get('title') || '', original_title: p.get('original') || '' });
  var titles = manual ? Promise.resolve([]) : withTimeout(tmdbTitlesById(p.get('kind'), p.get('tmdb')), 4000, []);
  return titles.then(function (extra) {
    var queries = manual ? base : ua.mergeQueries(extra, base);
    if (!queries.length) return { ok: true, queries: [], results: {} };
    var left = API_SEARCH_TIMEOUT - (Date.now() - started);
    return Promise.all(ids.map(function (id) {
      var key = 'apisearch:' + id + ':' + JSON.stringify([queries, year, serial, manual]);
      var job = memo(key, SOURCE_TTL, function () {
        var src = ua.sourceConfig(id);
        if (src.engine === 'dle') {
          return withGeoRetry(id, function () {
            return dleClient(id).searchAll(queries, { year: year, serial: manual ? undefined : serial, manual: manual });
          });
        }
        return ua.searchAll(animeonClient, queries, year);
      });
      var PENDING = {};
      return withTimeout(job.then(function (list) {
        return { list: list };
      }, function (err) {
        return errorJson(err);
      }), left, PENDING).then(function (r) {
        return [id, r === PENDING ? { pending: true } : r];
      });
    })).then(function (rows) {
      var results = {};
      rows.forEach(function (r) { results[r[0]] = r[1]; });
      return { ok: true, queries: queries, results: results };
    });
  });
}

function animeonVoices(id) {
  return memo('aon:tr:' + id, SOURCE_TTL, function () {
    return animeonClient.translations(id);
  });
}

/* fromStart: фільм у Ashdi/Moon — єдина «серія» з номером 0, без fromStart список порожній. */
function animeonPage(id, player, translation, skip, take, fromStart) {
  return memo('aon:ep:' + [id, player, translation, skip, take, fromStart ? 'fs' : ''].join(':'), SOURCE_TTL, function () {
    return animeonClient.episodes(id, player, translation, skip, take, !!fromStart);
  });
}

/* Порядок плеєрів як у плагіні: обраний — першим, далі порядок платформи; стабільно. */
function orderFor(players, pref, platform) {
  var order = API_ORDER[platform] || API_ORDER.browser;
  return players.map(function (p, i) {
    var at = order.indexOf(p.name);
    return { p: p, i: i, r: pref && p.name === pref ? -1 : (at < 0 ? 9 : at) };
  }).sort(function (a, b) {
    return a.r - b.r || a.i - b.i;
  }).map(function (x) { return x.p; });
}

/* Потік серії AnimeON — та сама послідовність, що resolveAnimeon у плагіні:
   плеєри по черзі, перший прямий потік; інакше останній iframe-запас. */
function apiAnimeonStream(p) {
  var id = p.get('id');
  var translation = p.get('translation');
  var number = Number(p.get('episode')) || 1;
  var knownId = p.get('epid');
  var listId = p.get('list');
  var pref = p.get('pref') || '';
  var platform = p.get('platform') === 'android' ? 'android' : 'browser';
  /* film=1: кожен плеєр бере свій єдиний запис зі списку fromStart (Ashdi/Moon — серія 0, Fenix — 1). */
  var film = p.get('film') === '1';
  if (!id || !translation) return Promise.reject(apiError('Немає id або озвучки', 400));
  var key = 'aon:st:' + [id, translation, number, pref, platform, film ? 'film' : ''].join(':');
  return memo(key, PLAY_TTL, function () {
    return animeonVoices(id).then(function (voices) {
      var voice = null;
      voices.forEach(function (v) {
        if (String(v.id) === String(translation)) voice = v;
      });
      if (!voice) throw apiError('Озвучку не знайдено', 404);
      var order = orderFor(voice.players, pref, platform);
      function episodeId(player) {
        if (knownId && String(player.id) === String(listId)) return Promise.resolve(knownId);
        if (film) {
          return animeonPage(id, player.id, voice.id, 0, 100, true).then(function (page) {
            if (page.episodes.length === 1) return page.episodes[0].id;
            var hit = 0;
            page.episodes.forEach(function (e) {
              if (!hit && Number(e.episode) === number) hit = e.id;
            });
            return hit;
          });
        }
        var skip = Math.max(0, Math.floor((number - 1) / 100) * 100);
        return animeonPage(id, player.id, voice.id, skip, 100).then(function (page) {
          var hit = 0;
          page.episodes.forEach(function (e) {
            if (!hit && Number(e.episode) === number) hit = e.id;
          });
          return hit;
        });
      }
      function step(i, lastExternal) {
        if (i >= order.length) {
          if (lastExternal) return lastExternal;
          throw apiError('Не вдалося отримати відео', 404);
        }
        var player = order[i];
        return episodeId(player).then(function (epId) {
          if (!epId) return step(i + 1, lastExternal);
          return animeonClient.episodeLink(epId).then(function (link) {
            return ua.resolveVideo(link.videoUrl, { fetchText: ua.fetchText, selection: link.selection, referer: ANIMEON_HOST + '/' });
          }).then(function (stream) {
            if (stream) stream.via = player.name;
            if (stream && stream.url && !stream.external) return stream;
            return step(i + 1, stream && stream.url ? stream : lastExternal);
          }, function () {
            return step(i + 1, lastExternal);
          });
        }, function () {
          return step(i + 1, lastExternal);
        });
      }
      return step(0, null);
    });
  });
}

/* Потік серії DLE: плагін передає джерела серії (вже в порядку обраного плеєра)
   і адресу сторінки (referer); сервер пробує їх по черзі, як resolveEpisode. */
function apiDleStream(p) {
  var sid = p.get('source');
  var src = ua.sourceConfig(sid);
  var titleUrl = p.get('title') || '';
  var items;
  try {
    items = JSON.parse(p.get('items') || '[]');
  } catch (e) {
    items = null;
  }
  if (!src || src.engine !== 'dle' || !Array.isArray(items) || !items.length) return Promise.reject(apiError('Неправильний запит потоку', 400));
  if (titleUrl && !safeUrl(titleUrl)) return Promise.reject(apiError('Недозволена адреса', 400));
  var clean = items.slice(0, 8).map(function (it) {
    var o = { season: Number(it.season) || 0, episode: Number(it.episode) || 0, voice: String(it.voice || ''), player: String(it.player || '') };
    if (it.file && safeUrl(it.file)) o.file = String(it.file);
    if (it.page && safeUrl(it.page)) o.page = String(it.page);
    if (it.stream && it.stream.url && safeUrl(it.stream.url)) o.stream = it.stream;
    return o;
  }).filter(function (o) { return o.file || o.page || o.stream; });
  if (!clean.length) return Promise.reject(apiError('Немає джерел для серії', 400));
  var key = 'dle:st:' + sid + ':' + titleUrl + ':' + JSON.stringify(clean);
  return memo(key, PLAY_TTL, function () {
    return withGeoRetry(sid, function () {
      var client = dleClient(sid);
      if (titleUrl) client.ctx.titleUrl = titleUrl;
      return ua.resolveEpisode(client.ctx, { sources: clean });
    });
  });
}

/* Сторінка DLE без службових полів: дерево сезонів → озвучок → серій → джерел. */
function slimPage(page) {
  return {
    url: page.url,
    title: page.title,
    original: page.original,
    names: page.names,
    year: page.year,
    poster: page.poster,
    description: page.description,
    type: page.type,
    season: page.season,
    serial: page.serial,
    tree: page.tree,
    notes: page.notes
  };
}

function apiDleTitle(p) {
  var sid = p.get('source');
  var src = ua.sourceConfig(sid);
  var url = p.get('url') || '';
  if (!src || src.engine !== 'dle') return Promise.reject(apiError('Невідоме джерело', 400));
  var host = (url.match(/^https?:\/\/([^\/:]+)/i) || [])[1] || '';
  if (!safeUrl(url) || !(src.hostRe ? src.hostRe.test(host) : host === new URL(src.host).hostname)) return Promise.reject(apiError('Адреса не належить джерелу ' + src.name, 400));
  return memo('dle:title:' + sid + ':' + url, SOURCE_TTL, function () {
    return withGeoRetry(sid, function () {
      return dleClient(sid).title(url);
    }).then(slimPage);
  });
}

function apiRoute(name, p) {
  if (name === 'health') return Promise.resolve({ ok: true, version: ua.version, tmdb: !!TMDB_KEY, uaEgress: egress.enabled(), egress: egress.stats });
  if (name === 'search') return apiSearch(p);
  var job = null;
  if (name === 'animeon/translations') job = animeonVoices(p.get('id')).then(function (voices) { return { ok: true, voices: voices }; });
  else if (name === 'animeon/episodes') {
    job = animeonPage(p.get('id'), p.get('player'), p.get('translation'), Math.max(0, Number(p.get('skip')) || 0), Math.min(100, Number(p.get('take')) || 100), p.get('fromStart') === '1').then(function (page) {
      return { ok: true, page: page };
    });
  } else if (name === 'dle/title') job = apiDleTitle(p).then(function (page) { return { ok: true, page: page }; });
  else if (name === 'stream') {
    job = (p.get('source') === 'animeon' ? apiAnimeonStream(p) : apiDleStream(p)).then(function (stream) {
      return { ok: true, stream: stream };
    });
  }
  if (!job) return Promise.resolve({ ok: false, error: { message: 'Невідомий метод API', status: 404 } });
  return deadline(job, API_TIMEOUT);
}

/* ---------- Маніфест і сторінка налаштування ---------- */

function manifest(enabled, custom, disabled) {
  var names = SOURCES.filter(function (s) { return enabled.indexOf(s.id) >= 0; }).map(function (s) { return s.name; });
  var catalogs = catalog.manifestCatalogs(disabled);
  var resources = [{ name: 'stream', types: ['movie', 'series', 'anime'], idPrefixes: ['tt', 'kitsu:', 'animeon:'] }];
  if (catalogs.length) resources.unshift('catalog', { name: 'meta', types: ['series', 'movie'], idPrefixes: ['animeon:'] });
  return {
    id: 'ua.treamz.sources',
    version: '1.1.0',
    name: 'Українські джерела',
    description: 'Українська озвучка з AnimeON і DLE-сайтів (' + names.join(', ') + '). Каталог AnimeON: нові серії, популярне, онгоїнги, пошук. Той самий рушій, що й у плагіні для Lampa.' + (custom ? '' : ' Налаштуйте джерела й каталоги на сторінці /configure.'),
    resources: resources,
    types: ['movie', 'series', 'anime'],
    idPrefixes: ['tt', 'kitsu:', 'animeon:'],
    catalogs: catalogs,
    behaviorHints: { configurable: true, configurationRequired: false }
  };
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function configurePage(base, enabled, disabled) {
  var rows = SOURCES.map(function (s) {
    var note = s.geo ? ' <span class="note">' + (egress.enabled() ? 'через український вихід сервера' : 'може працювати лише з українського IP') + '</span>' : '';
    return '<label><input type="checkbox" class="src" value="' + s.id + '"' + (enabled.indexOf(s.id) >= 0 ? ' checked' : '') + '> <b>' + esc(s.name) + '</b> — ' + esc(s.descr) + note + '</label>';
  }).join('\n');
  var cats = animeonCatalog.KEYS.map(function (k) {
    return '<label><input type="checkbox" class="cat" value="' + k + '"' + (disabled.indexOf(k) < 0 ? ' checked' : '') + '> ' + esc(animeonCatalog.LABELS[k] || k) + '</label>';
  }).join('\n');
  var all = JSON.stringify(SOURCE_IDS);
  return '<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Українські джерела — налаштування</title><style>' +
    ':root{color-scheme:dark}body{margin:0;background:#111318;color:#e8eaf0;font:16px/1.6 -apple-system,"Segoe UI",Roboto,sans-serif}' +
    'main{max-width:680px;margin:0 auto;padding:40px 20px 64px}h1{font-size:26px;margin:0 0 6px}p{color:#9aa3b2}' +
    'label{display:block;padding:10px 12px;border:1px solid #232833;border-radius:10px;margin:8px 0;background:#171b22}' +
    '.note{color:#f2c14e;font-size:13px}a.btn{display:inline-block;margin:18px 12px 0 0;padding:12px 18px;border-radius:10px;background:#3d6b93;color:#fff;text-decoration:none}' +
    'code{display:block;margin-top:14px;padding:12px;border-radius:10px;background:#171b22;border:1px solid #2a2f3a;overflow-wrap:anywhere;color:#7cc4ff}' +
    'h2{font-size:19px;margin:28px 0 0}</style></head><body><main><h1>Українські джерела</h1><p>Аддон для Stremio і Nuvio. Позначте джерела й установіть аддон.</p>' +
    rows +
    '<h2>Каталог AnimeON</h2><p>Рядки на головній Stremio/Nuvio і в пошуку; картка тайтлу із серіями українською.</p>' + cats +
    '<a class="btn" id="install" href="#">Встановити в Stremio</a><a class="btn" id="copy" href="#">Скопіювати адресу</a><code id="url"></code>' +
    '<script>var base=' + JSON.stringify(base) + ',all=' + all + ';' +
    'function url(){var on=[].slice.call(document.querySelectorAll("input.src:checked")).map(function(x){return x.value});' +
    'var off=[].slice.call(document.querySelectorAll("input.cat:not(:checked)")).map(function(x){return "no-"+x.value});' +
    'var cfg=(on.length&&on.length<all.length?on:[]).concat(off).join(",");return base+(cfg?"/"+cfg:"")+"/manifest.json"}' +
    'function upd(){var u=url();document.getElementById("url").textContent=u;document.getElementById("install").href=u.replace(/^https?:/,"stremio:")}' +
    '[].forEach.call(document.querySelectorAll("input"),function(x){x.onchange=upd});' +
    'document.getElementById("copy").onclick=function(e){e.preventDefault();navigator.clipboard&&navigator.clipboard.writeText(url())};upd();' +
    '</script></main></body></html>';
}

/* ---------- HTTP ---------- */

function publicBase(req) {
  var ph = req.headers['x-public-host'];
  if (ph && /^[a-z0-9.-]+$/i.test(ph)) return 'https://' + ph;
  if (PUBLIC_URL) return PUBLIC_URL;
  var proto = req.headers['x-forwarded-proto'] || 'http';
  return proto + '://' + (req.headers.host || 'localhost:' + PORT);
}

function send(res, status, body, headers) {
  var h = Object.assign({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS'
  }, headers || {});
  res.writeHead(status, h);
  res.end(res.req && res.req.method === 'HEAD' ? undefined : body);
}

function sendJson(res, obj, maxAge) {
  send(res, 200, JSON.stringify(obj), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=' + (maxAge || 0)
  });
}

var TOP = { 'manifest.json': 1, stream: 1, catalog: 1, meta: 1, play: 1, configure: 1, health: 1, api: 1, '': 1 };

/* extra Stremio: «genre=Бойовик&skip=30» (сегмент шляху, закодований). */
function parseExtra(seg) {
  var out = {};
  if (!seg) return out;
  String(seg).replace(/\.json$/, '').split('&').forEach(function (pair) {
    var i = pair.indexOf('=');
    if (i <= 0) return;
    var k;
    var v;
    try {
      k = decodeURIComponent(pair.slice(0, i));
      v = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
    } catch (e) {
      return;
    }
    out[k] = v;
  });
  return out;
}

function route(req, res) {
  var u = new URL(req.url, 'http://x');
  var parts = u.pathname.split('/').slice(1);
  if (req.method === 'OPTIONS') return send(res, 204, '');
  var cfgSeg = '';
  if (parts.length > 1 && !TOP[parts[0]]) cfgSeg = parts.shift();
  var enabled = parseConfig(cfgSeg);
  var disabled = disabledCatalogs(cfgSeg);
  var base = publicBase(req);
  var head = parts[0] || '';

  if (head === '') return send(res, 302, '', { Location: base + '/configure' });
  if (head === 'api' && parts[1] === 'v1') {
    var name = parts.slice(2).join('/');
    return apiRoute(name, u.searchParams).then(function (out) {
      sendJson(res, out, 0);
    }, function (err) {
      sendJson(res, errorJson(err), 0);
    });
  }
  if (head === 'health') return sendJson(res, { ok: true, version: ua.version, tmdb: !!TMDB_KEY, uaEgress: egress.enabled() });
  if (head === 'configure') {
    return send(res, 200, configurePage(base, enabled, disabled), { 'Content-Type': 'text/html; charset=utf-8' });
  }
  if (head === 'manifest.json') {
    /* Жанри для фільтрів каталогу — з AnimeON; перший запит після старту чекає їх до 3 с. */
    return withTimeout(catalog.loadGenres(), 3000, []).then(function () {
      sendJson(res, manifest(enabled, !!cfgSeg, disabled), 3600);
    });
  }
  if (head === 'catalog' && (parts.length === 3 || parts.length === 4)) {
    var cid = decodeURIComponent(parts[2].replace(/\.json$/, ''));
    var extra = parseExtra(parts[3]);
    return catalog.loadGenres().then(function () {
      return catalog.catalog(parts[1], cid, extra);
    }).then(function (out) {
      sendJson(res, out, out.cacheMaxAge || 0);
    }, function (err) {
      console.error('catalog', cid, err && err.message);
      sendJson(res, { metas: [] });
    });
  }
  if (head === 'meta' && parts.length === 3) {
    var mref = parseId(parts[1], decodeURIComponent(parts[2].replace(/\.json$/, '')));
    if (!mref || mref.kind !== 'animeon') return sendJson(res, { meta: null });
    return catalog.meta(mref.id).then(function (out) {
      sendJson(res, out, out.cacheMaxAge || 0);
    }, function (err) {
      console.error('meta', mref.id, err && err.message);
      sendJson(res, { meta: null });
    });
  }
  if (head === 'stream' && parts.length === 3) {
    var type = parts[1];
    var id = decodeURIComponent(parts[2].replace(/\.json$/, ''));
    return handleStream(type, id, enabled, base).then(function (out) {
      sendJson(res, out, out.cacheMaxAge || 0);
    }, function (err) {
      console.error('stream', id, err && err.message);
      sendJson(res, { streams: [] });
    });
  }
  if (head === 'play' && parts[1]) {
    return handlePlay(parts[1].replace(/\.[a-z0-9]+$/i, '')).then(function (r) {
      if (r.status === 302) return send(res, 302, '', { Location: r.location, 'Cache-Control': 'no-store' });
      send(res, r.status, r.text, { 'Content-Type': 'text/plain; charset=utf-8' });
    });
  }
  send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
}

function createServer() {
  return http.createServer(function (req, res) {
    try {
      var r = route(req, res);
      if (r && r.then) r.then(null, function (e) {
        console.error('route', e);
        if (!res.headersSent) send(res, 500, 'Помилка сервера');
      });
    } catch (e) {
      console.error('route', e);
      if (!res.headersSent) send(res, 500, 'Помилка сервера');
    }
  });
}

module.exports = {
  createServer: createServer,
  parseId: parseId,
  getMeta: getMeta,
  encodeToken: encodeToken,
  decodeToken: decodeToken,
  animeonStreams: animeonStreams,
  dleStreams: dleStreams,
  tmdbEnabled: function () { return !!TMDB_KEY; }
};

if (require.main === module) {
  createServer().listen(PORT, function () {
    console.log('Українські джерела (Stremio) на порту ' + PORT + (TMDB_KEY ? ', TMDB' : ', Cinemeta + Вікідані'));
  });
}
