/*
 * StreamHub for Lampa: a "StreamHub" button on the card and a list in the look of lampa-ua's
 * "Українські джерела" (the online_prestige cards, the Source / Filter bar, the "continue" row).
 *
 * Series: the season's episodes from TMDB (still, number, title, date, watch progress); Enter
 * asks /streams for that episode and plays the stream of the chosen site and voice, or shows
 * the list when there is no such one. The next episodes go into the player's playlist and are
 * resolved when the player reaches them. Films: every stream is a card.
 *
 * ES5 on purpose: old TVs (Tizen, webOS, Android TV WebViews) run it.
 */
(function () {
  'use strict';

  if (typeof Lampa === 'undefined' || window.streamhub_online_plugin) return;
  window.streamhub_online_plugin = true;

  var VERSION = '2.0';
  var COMPONENT = 'streamhub_online';
  var script = document.currentScript || (function () {
    var list = document.getElementsByTagName('script');
    for (var i = list.length - 1; i >= 0; i--) if (/\/(online_mod|plugin)\.js/.test(list[i].src || '')) return list[i];
    return list[list.length - 1];
  })();
  var ORIGIN = String((script && script.src) || '').replace(/\/(online_mod|plugin)\.js.*$/, '') || 'https://streamhub.treamz.me';

  /* ---------- Text ---------- */

  var STRINGS = {
    streamhub_title: { ru: 'StreamHub', uk: 'StreamHub', en: 'StreamHub' },
    streamhub_source: { ru: 'Источник', uk: 'Джерело', en: 'Source' },
    streamhub_filter: { ru: 'Фильтр', uk: 'Фільтр', en: 'Filter' },
    streamhub_all: { ru: 'Все источники', uk: 'Усі джерела', en: 'All sources' },
    streamhub_any_voice: { ru: 'Любая', uk: 'Будь-яка', en: 'Any' },
    streamhub_season: { ru: 'Сезон', uk: 'Сезон', en: 'Season' },
    streamhub_voice: { ru: 'Озвучка', uk: 'Озвучка', en: 'Voice' },
    streamhub_episode: { ru: 'Серия', uk: 'Серія', en: 'Episode' },
    streamhub_streams: { ru: 'Потоки', uk: 'Потоки', en: 'Streams' },
    streamhub_loading: { ru: 'Ищем потоки…', uk: 'Шукаємо потоки…', en: 'Looking for streams…' },
    streamhub_empty: { ru: 'Ничего не найдено', uk: 'Нічого не знайдено', en: 'Nothing found' },
    streamhub_empty_text: { ru: 'Ни один источник не нашёл потоков. Попробуйте позже или выберите другой источник.', uk: 'Жодне джерело не знайшло потоків. Спробуйте пізніше або виберіть інше джерело.', en: 'No source found a stream. Try again later or pick another source.' },
    streamhub_not_aired: { ru: 'Ещё не вышла', uk: 'Ще не вийшла', en: 'Not aired yet' },
    streamhub_continue: { ru: 'Продолжить', uk: 'Продовжити', en: 'Continue' },
    streamhub_nothing_watched: { ru: 'Вы ещё не смотрели', uk: 'Ви ще не дивилися', en: 'Not watched yet' },
    streamhub_error: { ru: 'Сервер не ответил', uk: 'Сервер не відповів', en: 'The server did not answer' },
    streamhub_no_voice: { ru: 'Этой озвучки нет, выберите поток', uk: 'Цієї озвучки немає, виберіть потік', en: 'This voice is missing, pick a stream' },
    streamhub_set_sources: { ru: 'Источники', uk: 'Джерела', en: 'Sources' },
    streamhub_set_sources_extra: { ru: 'CloudStream (выключены по умолчанию)', uk: 'CloudStream (вимкнені за замовчуванням)', en: 'CloudStream (off by default)' },
    streamhub_set_sources_off: { ru: 'Выключенные источники не опрашиваются', uk: 'Вимкнені джерела не опитуються', en: 'Sources that are off are not asked' },
    streamhub_set_sort: { ru: 'Сортировка потоков', uk: 'Сортування потоків', en: 'Stream order' },
    streamhub_set_sort_descr: { ru: 'Порядок потоков в списке серии или фильма', uk: 'Порядок потоків у списку серії чи фільму', en: 'The order of streams in an episode or film list' },
    streamhub_sort_source: { ru: 'По источнику', uk: 'За джерелом', en: 'By source' },
    streamhub_sort_quality: { ru: 'По качеству, лучшее сверху', uk: 'За якістю, найкраща вгорі', en: 'By quality, best first' },
    streamhub_set_modules: { ru: 'Мои модули', uk: 'Мої модулі', en: 'My modules' },
    streamhub_set_modules_descr: { ru: 'Модули StreamHub на ваших серверах: адрес и ключ. Их потоки добавляются к остальным', uk: 'Модулі StreamHub на ваших серверах: адреса й ключ. Їхні потоки додаються до решти', en: 'StreamHub modules on your own servers: address and key. Their streams join the others' },
    streamhub_modules_count: { ru: 'Подключено: ', uk: 'Підключено: ', en: 'Added: ' },
    streamhub_module_add: { ru: 'Добавить модуль', uk: 'Додати модуль', en: 'Add a module' },
    streamhub_module_url: { ru: 'Адрес модуля (https://сервер или http://IP:порт)', uk: 'Адреса модуля (https://сервер або http://IP:порт)', en: 'Module address (https://server or http://IP:port)' },
    streamhub_module_key: { ru: 'Ключ модуля (пусто, если нет)', uk: 'Ключ модуля (порожньо, якщо немає)', en: 'Module key (empty if none)' },
    streamhub_module_checking: { ru: 'Проверяем модуль…', uk: 'Перевіряємо модуль…', en: 'Checking the module…' },
    streamhub_module_added: { ru: 'Модуль добавлен: ', uk: 'Модуль додано: ', en: 'Module added: ' },
    streamhub_module_failed: { ru: 'Модуль не подключился: ', uk: 'Модуль не підключився: ', en: 'The module did not connect: ' },
    streamhub_module_remove: { ru: 'Убрать модуль', uk: 'Прибрати модуль', en: 'Remove the module' },
    streamhub_module_removed: { ru: 'Модуль убран', uk: 'Модуль прибрано', en: 'Module removed' },
    streamhub_module_dup: { ru: 'Этот модуль уже добавлен', uk: 'Цей модуль уже додано', en: 'This module is already added' },
    streamhub_module_max: { ru: 'Не больше 5 модулей', uk: 'Не більше 5 модулів', en: 'Up to 5 modules' },
    streamhub_cancel: { ru: 'Отмена', uk: 'Скасувати', en: 'Cancel' }
  };

  /* Source descriptions by id, in the app's language (the server's are in one language). */
  var SOURCE_TEXT = {
    animeon: { en: 'Anime in Ukrainian: search, dubs, episodes', uk: 'Аніме українською: пошук, озвучки, серії', ru: 'Аниме на украинском: поиск, озвучки, серии' },
    uakino: { en: 'Films, series, cartoons in Ukrainian', uk: 'Фільми, серіали, мультфільми', ru: 'Фильмы, сериалы, мультфильмы на украинском' },
    uaserials: { en: 'Series and films in Ukrainian', uk: 'Серіали й фільми', ru: 'Сериалы и фильмы на украинском' },
    uaflix: { en: 'Films, series, anime in Ukrainian', uk: 'Фільми, серіали, аніме', ru: 'Фильмы, сериалы, аниме на украинском' },
    eneyida: { en: 'Films and series in Ukrainian', uk: 'Фільми й серіали', ru: 'Фильмы и сериалы на украинском' },
    uafilm: { en: 'Films and series in Ukrainian (klonua)', uk: 'Фільми й серіали (klonua)', ru: 'Фильмы и сериалы на украинском (klonua)' },
    kinotron: { en: 'Films and series in Ukrainian', uk: 'Фільми й серіали', ru: 'Фильмы и сериалы на украинском' },
    anitube: { en: 'Anime in Ukrainian: dubs, Ashdi/Moon players', uk: 'Аніме: озвучки, плеєри Ashdi/Moon', ru: 'Аниме на украинском: озвучки, плееры Ashdi/Moon' },
    animeua: { en: 'Anime in Ukrainian', uk: 'Аніме', ru: 'Аниме на украинском' },
    rezka: { en: 'Films and series, Russian dubs', uk: 'Фільми й серіали, російська озвучка', ru: 'Фильмы и сериалы, русская озвучка' },
    kodik: { en: 'Anime, films and series, Russian dubs', uk: 'Аніме, фільми й серіали, російська озвучка', ru: 'Аниме, фильмы и сериалы, русская озвучка' },
    miruro: { en: 'Anime in English: subtitles and dub', uk: 'Аніме англійською: субтитри та дубляж', ru: 'Аниме на английском: субтитры и дубляж' },
    anikoto: { en: 'Anime in English: subtitles and dub', uk: 'Аніме англійською: субтитри та дубляж', ru: 'Аниме на английском: субтитры и дубляж' },
    sweetfox: { en: 'Films and series in English, up to 4K', uk: 'Фільми та серіали англійською, до 4K', ru: 'Фильмы и сериалы на английском, до 4K' },
    cinejoy: { en: 'Films and series in English, up to 4K', uk: 'Фільми та серіали англійською, до 4K', ru: 'Фильмы и сериалы на английском, до 4K' },
    huhu: { en: 'Films and series, mostly German dubs', uk: 'Фільми та серіали, переважно німецька озвучка', ru: 'Фильмы и сериалы, в основном немецкая озвучка' },
    flemmix: { en: 'Films and series in French: VF and VOSTFR', uk: 'Фільми та серіали французькою: озвучка (VF) і субтитри (VOSTFR)', ru: 'Фильмы и сериалы на французском: озвучка (VF) и субтитры (VOSTFR)' }
  };

  function lang() {
    var l = 'ru';
    try { l = Lampa.Storage.field('language') || 'ru'; } catch (e) {}
    return l === 'uk' || l === 'en' ? l : 'ru';
  }

  function t(key) {
    var s = STRINGS[key];
    return s ? s[lang()] || s.ru : key;
  }

  /* ---------- Look: the same online_prestige cards as lampa-ua ---------- */

  var BUTTON_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><rect x="1.5" y="3.5" width="21" height="17" rx="4" stroke="currentColor" stroke-width="2.2"/><path d="M9.5 8.2v7.6l6.3-3.8z" fill="currentColor"/></svg>';

  var TPL = {
    shub_prestige_full: '<div class="online-prestige online-prestige--full selector">' +
      '<div class="online-prestige__img"><img alt=""><div class="online-prestige__loader"></div></div>' +
      '<div class="online-prestige__body">' +
      '<div class="online-prestige__head"><div class="online-prestige__title">{title}</div><div class="online-prestige__time">{time}</div></div>' +
      '<div class="online-prestige__timeline"></div>' +
      '<div class="online-prestige__footer"><div class="online-prestige__info">{info}</div><div class="online-prestige__quality">{quality}</div></div>' +
      '</div></div>',
    shub_prestige_watched: '<div class="online-prestige online-prestige-watched selector">' +
      '<div class="online-prestige-watched__icon"><svg width="21" height="21" viewBox="0 0 21 21" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="10.5" cy="10.5" r="9" stroke="currentColor" stroke-width="3"/><path d="M14.8477 10.5628L8.20312 14.399L8.20313 6.72656L14.8477 10.5628Z" fill="currentColor"/></svg></div>' +
      '<div class="online-prestige-watched__body"></div></div>',
    shub_prestige_empty: '<div class="online-empty">' +
      '<div class="online-empty__title">{title}</div>' +
      '<div class="online-empty__time">{text}</div>' +
      '<div class="online-empty__templates">' +
      '<div class="online-empty-template"><div class="online-empty-template__ico"></div><div class="online-empty-template__body"></div></div>' +
      '<div class="online-empty-template"><div class="online-empty-template__ico"></div><div class="online-empty-template__body"></div></div>' +
      '<div class="online-empty-template"><div class="online-empty-template__ico"></div><div class="online-empty-template__body"></div></div>' +
      '</div></div>'
  };

  var FLEX = 'display:-webkit-box;display:-webkit-flex;display:-ms-flexbox;display:flex;';
  var CENTER = '-webkit-box-align:center;-webkit-align-items:center;-ms-flex-align:center;align-items:center;';
  var CSS = ('<style id="shub_style">' +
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
    '& .online-prestige--dim{opacity:.45}' +
    '& .online-prestige-watched{padding:1em}' +
    '& .online-prestige-watched__icon>svg{width:1.5em;height:1.5em}' +
    '& .online-prestige-watched__body{padding-left:1em;padding-top:.1em;' + FLEX + '-webkit-flex-wrap:wrap;flex-wrap:wrap}' +
    '& .online-prestige-watched__body>span+span::before{content:" ● ";vertical-align:top;display:inline-block;margin:0 .5em}' +
    '& .online-empty{line-height:1.4}' +
    '& .online-empty__title{font-size:1.8em;margin-bottom:.3em}' +
    '& .online-empty__time{font-size:1.2em;font-weight:300;margin-bottom:1.6em}' +
    '& .online-empty__templates .online-empty-template:nth-child(2){opacity:.5}' +
    '& .online-empty__templates .online-empty-template:nth-child(3){opacity:.2}' +
    '& .online-empty-template{background-color:rgba(255,255,255,.3);padding:1em;' + FLEX + CENTER + 'border-radius:.3em}' +
    '& .online-empty-template>*{background:rgba(0,0,0,.3);border-radius:.3em}' +
    '& .online-empty-template__ico{width:4em;height:4em;margin-right:2.4em}' +
    '& .online-empty-template__body{height:1.7em;width:70%}' +
    '& .online-empty-template+.online-empty-template{margin-top:1em}' +
    '& .shub_badge{display:inline-block;margin-left:.6em;padding:.1em .5em;border-radius:.3em;background:rgba(255,255,255,.18);font-size:.85em}' +
    '@media screen and (max-width:480px){& .online-prestige__body{padding:.8em 1.2em}& .online-prestige__img{width:7em;min-height:6em}& .online-prestige__title{font-size:1.4em}}' +
    '</style>').replace(/&/g, '.shub_online');

  /* ---------- Helpers ---------- */

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function tpl(name, data) {
    var html = TPL[name];
    var k;
    for (k in data) if (data.hasOwnProperty(k)) html = html.split('{' + k + '}').join(data[k]);
    return $(html);
  }

  function hash(s) {
    try { return Lampa.Utils.hash(s); } catch (e) { return s; }
  }

  function timelineView(h) {
    try { return Lampa.Timeline && Lampa.Timeline.view ? Lampa.Timeline.view(h) : null; } catch (e) { return null; }
  }

  function secondsToTime(sec) {
    try { return Lampa.Utils.secondsToTime(sec, true); } catch (e) {}
    var m = Math.round(sec / 60);
    return m ? m + ' min' : '';
  }

  function tmdbImage(path, size) {
    if (!path) return '';
    try { if (Lampa.Api && Lampa.Api.img) return Lampa.Api.img(path, size || 'w300'); } catch (e) {}
    try { if (Lampa.TMDB && Lampa.TMDB.image) return Lampa.TMDB.image('t/p/' + (size || 'w300') + path); } catch (e2) {}
    return 'https://image.tmdb.org/t/p/' + (size || 'w300') + path;
  }

  function tmdb(path) {
    return new Promise(function (resolve, reject) {
      try {
        Lampa.Api.sources.tmdb.get(path, {}, resolve, reject);
      } catch (e) {
        reject(e);
      }
    });
  }

  function storeGet(key) {
    var v;
    try { v = Lampa.Storage.get(key, '{}'); } catch (e) { v = {}; }
    if (typeof v === 'string') { try { v = JSON.parse(v || '{}'); } catch (e2) { v = {}; } }
    return v && typeof v === 'object' ? v : {};
  }

  /* The last 300 cards only. */
  function storeSet(key, data) {
    var keys = [];
    var k;
    for (k in data) if (data.hasOwnProperty(k)) keys.push(k);
    if (keys.length > 300) {
      keys.sort(function (a, b) { return (data[a].ts || 0) - (data[b].ts || 0); });
      for (var i = 0; i < keys.length - 300; i++) delete data[keys[i]];
    }
    try { Lampa.Storage.set(key, data); } catch (e) {}
  }

  function noty(text) {
    try { Lampa.Noty.show(String(text)); } catch (e) {}
  }

  /* ---------- Settings: sources, order, the user's modules ---------- */

  var SETTINGS_ID = 'streamhub';
  var knownSources = [];

  /* A source marked defaultOff by its provider (CloudStream's plugins) stays off until turned on. */
  function sourceOn(src) {
    var def = !src.defaultOff;
    var v;
    try { v = Lampa.Storage.get('streamhub_src_' + src.id, def); } catch (e) { v = def; }
    if (v === undefined || v === null || v === '') return def;
    return v !== false && v !== 'false' && v !== 0 && v !== '0';
  }

  function modules() {
    var v;
    try { v = Lampa.Storage.get('streamhub_modules', '[]'); } catch (e) { v = []; }
    if (typeof v === 'string') { try { v = JSON.parse(v || '[]'); } catch (e2) { v = []; } }
    return Object.prototype.toString.call(v) === '[object Array]' ? v : [];
  }

  function saveModules(list) {
    try { Lampa.Storage.set('streamhub_modules', list); } catch (e) {}
  }

  function sortByQuality() {
    var v = 'source';
    try { v = Lampa.Storage.get('streamhub_sort', 'source'); } catch (e) {}
    return v === 'quality';
  }

  function qualityRank(q) {
    var m = /(\d{3,4})p/i.exec(String(q || ''));
    return m ? -Number(m[1]) : 0;
  }

  /* What /streams gets: the sources left on (only when the choice differs from the default set,
     which the server applies by itself) and the user's modules. */
  function requestExtras() {
    var extra = {};
    if (knownSources.length) {
      var on = [];
      var changed = false;
      for (var i = 0; i < knownSources.length; i++) {
        var isOn = sourceOn(knownSources[i]);
        if (isOn) on.push(knownSources[i].id);
        if (isOn === Boolean(knownSources[i].defaultOff)) changed = true;
      }
      if (changed) extra.sources = on;
    }
    var mods = modules();
    if (mods.length) {
      extra.modules = [];
      for (var j = 0; j < mods.length; j++) extra.modules.push(mods[j].key ? { url: mods[j].url, key: mods[j].key } : { url: mods[j].url });
      // A module's own sources are namespaced on the server and must stay on.
      if (extra.sources) extra.sources = extra.sources.concat(mods.map(function (m) { return m.sources || []; }).reduce(function (a, b) { return a.concat(b); }, []));
    }
    return extra;
  }

  function xhrJson(method, url, body, timeout) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open(method, url, true);
      xhr.timeout = timeout || 30000;
      if (body) xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = function () {
        var data;
        try { data = JSON.parse(xhr.responseText); } catch (e) { return reject(new Error(t('streamhub_error'))); }
        if (xhr.status !== 200) return reject(new Error((data && data.error) || String(xhr.status)));
        resolve(data);
      };
      xhr.onerror = xhr.ontimeout = function () { reject(new Error(t('streamhub_error'))); };
      xhr.send(body ? JSON.stringify(body) : null);
    });
  }

  /* /streams (POST: module keys never go into a URL), with a little cache: the same episode is
     asked on focus and again on Enter. */
  var streamCache = {};
  function fetchStreams(q) {
    var body = {};
    var k;
    for (k in q) if (q.hasOwnProperty(k) && q[k] !== undefined && q[k] !== null && q[k] !== '') body[k] = q[k];
    var extra = requestExtras();
    for (k in extra) if (extra.hasOwnProperty(k)) body[k] = extra[k];
    var key = JSON.stringify(body);
    var hit = streamCache[key];
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.promise;
    var promise = xhrJson('POST', ORIGIN + '/streams', body, 30000).then(function (data) { return data.streams || []; });
    streamCache[key] = { at: Date.now(), promise: promise };
    promise.catch(function () { delete streamCache[key]; });
    return promise;
  }

  function addModule() {
    var mods = modules();
    if (mods.length >= 5) return noty(t('streamhub_module_max'));
    Lampa.Input.edit({ title: t('streamhub_module_url'), value: '', free: true, nosave: true }, function (url) {
      url = String(url || '').trim();
      if (!url) return openModules();
      Lampa.Input.edit({ title: t('streamhub_module_key'), value: '', free: true, nosave: true }, function (key) {
        key = String(key || '').trim();
        noty(t('streamhub_module_checking'));
        xhrJson('POST', ORIGIN + '/streams/check', key ? { url: url, key: key } : { url: url }, 15000).then(function (data) {
          if (!data.ok) throw new Error(data.error || 'error');
          var list = modules();
          for (var i = 0; i < list.length; i++) if (list[i].ns === data.ns) { noty(t('streamhub_module_dup')); return openModules(); }
          var provider = (data.providers || [])[0] || {};
          var sources = (provider.sources || []).map(function (x) { return x.id; });
          list.push({ url: data.url || url, key: key || undefined, ns: data.ns, name: provider.name || data.url || url, sources: sources });
          saveModules(list);
          streamCache = {};
          noty(t('streamhub_module_added') + (provider.name || url));
          openModules();
        }).catch(function (err) {
          noty(t('streamhub_module_failed') + (err && err.message));
          openModules();
        });
      });
    });
  }

  function openModules() {
    var mods = modules();
    var items = [{ title: t('streamhub_module_add'), add: true }];
    for (var i = 0; i < mods.length; i++) items.push({ title: mods[i].name || mods[i].url, subtitle: mods[i].url, index: i });
    var back = function () { try { Lampa.Controller.toggle('settings_component'); } catch (e) {} };
    Lampa.Select.show({
      title: t('streamhub_set_modules'),
      items: items,
      onBack: back,
      onSelect: function (a) {
        if (a.add) return addModule();
        Lampa.Select.show({
          title: a.title,
          items: [{ title: t('streamhub_module_remove'), remove: true }, { title: t('streamhub_cancel') }],
          onBack: openModules,
          onSelect: function (b) {
            if (b.remove) {
              var list = modules();
              list.splice(a.index, 1);
              saveModules(list);
              streamCache = {};
              noty(t('streamhub_module_removed'));
            }
            openModules();
          }
        });
      }
    });
  }

  function addSettings() {
    if (!Lampa.SettingsApi || !Lampa.SettingsApi.addComponent) return;
    Lampa.SettingsApi.addComponent({ component: SETTINGS_ID, name: 'StreamHub', icon: BUTTON_ICON });
    function title(text) {
      Lampa.SettingsApi.addParam({ component: SETTINGS_ID, param: { name: 'streamhub_title_' + text, type: 'title' }, field: { name: t(text) } });
    }
    function rest() {
      title('streamhub_set_sort');
      Lampa.SettingsApi.addParam({
        component: SETTINGS_ID,
        param: { name: 'streamhub_sort', type: 'select', values: { source: t('streamhub_sort_source'), quality: t('streamhub_sort_quality') }, 'default': 'source' },
        field: { name: t('streamhub_set_sort'), description: t('streamhub_set_sort_descr') }
      });
      title('streamhub_set_modules');
      Lampa.SettingsApi.addParam({
        component: SETTINGS_ID,
        param: { name: 'streamhub_modules_button', type: 'button' },
        field: { name: t('streamhub_set_modules'), description: t('streamhub_set_modules_descr') },
        onRender: function (item) {
          try { if (modules().length) item.find('.settings-param__descr').text(t('streamhub_modules_count') + modules().map(function (m) { return m.name || m.url; }).join(', ')); } catch (e) {}
        },
        onChange: openModules
      });
    }
    // Sources come from the server, so a new one shows up here by itself.
    xhrJson('GET', ORIGIN + '/streams/sources', null, 10000).then(function (data) {
      knownSources = data.sources || [];
      title('streamhub_set_sources');
      // Sources that are on by default first; the off-by-default ones (CloudStream) under their own title.
      var ordered = knownSources.filter(function (x) { return !x.defaultOff; }).concat(knownSources.filter(function (x) { return x.defaultOff; }));
      var titled = false;
      for (var i = 0; i < ordered.length; i++) {
        (function (src) {
          if (src.defaultOff && !titled) { titled = true; title('streamhub_set_sources_extra'); }
          var text = SOURCE_TEXT[src.id];
          var langs = (src.languages || []).join(', ').toUpperCase();
          var descr = text ? text[lang()] || text.en : src.description || '';
          Lampa.SettingsApi.addParam({
            component: SETTINGS_ID,
            param: { name: 'streamhub_src_' + src.id, type: 'trigger', 'default': !src.defaultOff },
            field: { name: src.name + (langs ? ' · ' + langs : ''), description: descr }
          });
        })(ordered[i]);
      }
      rest();
    }, rest);
  }

  /* ---------- The component ---------- */

  function Component(object) {
    var self = this;
    var movie = object.movie || {};
    var serial = Boolean(movie.name || movie.number_of_seasons || movie.first_air_date);
    var files = new Lampa.Explorer(object);
    var filter = new Lampa.Filter(object);
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var original = movie.original_title || movie.original_name || movie.title || movie.name || '';
    var cardKey = String(movie.id || original);
    var last = null;
    var destroyed = false;
    var token = 0;
    var imdb = movie.imdb_id || '';
    var seasons = [];
    var episodes = [];
    /* Long anime TMDB keeps as one season (Tokyo Revengers: S1 of 63) while Cinemeta, which the
       sources go by, splits it (24 + 13 + 13 + 13). Then the seasons are Cinemeta's and their
       episodes are TMDB's, cut at Cinemeta's counts: `split` holds each season's offset. */
    var split = null;
    var tmdbAll = null;
    var tmdbSeasonCount = 1;
    var filmStreams = [];
    var sitesSeen = [];
    var voicesSeen = [];

    /* What the user picked for this card: site, voice, season. */
    var choice = storeGet('streamhub_choice')[cardKey] || {};
    function saveChoice(patch) {
      var all = storeGet('streamhub_choice');
      var k;
      for (k in patch) if (patch.hasOwnProperty(k)) choice[k] = patch[k];
      choice.ts = Date.now();
      all[cardKey] = choice;
      storeSet('streamhub_choice', all);
    }

    function watched() {
      return storeGet('streamhub_watched')[cardKey] || null;
    }

    function saveWatched(entry) {
      var all = storeGet('streamhub_watched');
      all[cardKey] = entry;
      entry.ts = Date.now();
      storeSet('streamhub_watched', all);
    }

    function loading(on) {
      try { self.activity.loader(on); } catch (e) {}
      if (!on) try { self.activity.toggle(); } catch (e2) {}
    }

    function bindFocus(el) {
      el.on('hover:focus', function (e) {
        last = e.target;
        scroll.update($(e.target), true);
      });
    }

    function reset() {
      scroll.clear();
      try { scroll.reset(); } catch (e) {}
      last = null;
    }

    function empty(text) {
      reset();
      scroll.append(tpl('shub_prestige_empty', { title: esc(t('streamhub_empty')), text: esc(text || t('streamhub_empty_text')) }));
      loading(false);
    }

    function remember(list) {
      for (var i = 0; i < list.length; i++) {
        if (sitesSeen.indexOf(list[i].site) < 0) sitesSeen.push(list[i].site);
        if (voicesSeen.indexOf(list[i].voice) < 0) voicesSeen.push(list[i].voice);
      }
      refreshFilter();
    }

    /* The picked site and voice first, then the rest in server order. */
    function ordered(list) {
      var site = choice.site;
      var voice = choice.voice;
      var byQuality = sortByQuality();
      return list.map(function (s, i) { return { s: s, i: i }; }).sort(function (a, b) {
        function rank(s) {
          return (site && s.site !== site ? 2 : 0) + (voice && s.voice !== voice ? 1 : 0);
        }
        return rank(a.s) - rank(b.s) || (byQuality ? qualityRank(a.s.quality) - qualityRank(b.s.quality) : 0) || a.i - b.i;
      }).map(function (x) { return x.s; });
    }

    function matches(list) {
      var out = [];
      for (var i = 0; i < list.length; i++) {
        if (choice.site && list[i].site !== choice.site) continue;
        if (choice.voice && list[i].voice !== choice.voice) continue;
        out.push(list[i]);
      }
      return out;
    }

    function streamTitle(s) {
      return s.site + ' · ' + s.voice;
    }

    function playObject(s, title, view) {
      var o = { title: title, url: s.url, subtitles: s.subtitles || [] };
      if (s.quality) {
        o.quality = {};
        o.quality[s.quality] = s.url;
      }
      if (view) o.timeline = view;
      if (s.headers) o.headers = s.headers;
      return o;
    }

    /* ---------- Filter bar: Source, and Season / Voice ---------- */

    function refreshFilter() {
      var sort = [{ title: t('streamhub_all'), site: '', selected: !choice.site }];
      for (var i = 0; i < sitesSeen.length; i++) sort.push({ title: sitesSeen[i], site: sitesSeen[i], selected: choice.site === sitesSeen[i] });
      filter.set('sort', sort);
      filter.chosen('sort', [choice.site || t('streamhub_all')]);

      var items = [];
      var chosen = [];
      if (serial && seasons.length) {
        var sub = [];
        for (var j = 0; j < seasons.length; j++) {
          sub.push({ title: t('streamhub_season') + ' ' + seasons[j].season_number, index: j, selected: seasons[j].season_number === choice.season });
        }
        items.push({ title: t('streamhub_season'), subtitle: t('streamhub_season') + ' ' + (choice.season || 1), items: sub, stype: 'season' });
        chosen.push(t('streamhub_season') + ' ' + (choice.season || 1));
      }
      if (voicesSeen.length) {
        var voices = [{ title: t('streamhub_any_voice'), voice: '', selected: !choice.voice }];
        for (var v = 0; v < voicesSeen.length; v++) voices.push({ title: voicesSeen[v], voice: voicesSeen[v], selected: choice.voice === voicesSeen[v] });
        items.push({ title: t('streamhub_voice'), subtitle: choice.voice || t('streamhub_any_voice'), items: voices, stype: 'voice' });
        if (choice.voice) chosen.push(choice.voice);
      }
      filter.set('filter', items);
      filter.chosen('filter', chosen.length ? [chosen.join(' · ')] : []);
    }

    function closeSelect() {
      try { Lampa.Select.close(); } catch (e) {}
    }

    function onFilterSelect(type, a, b) {
      closeSelect();
      if (type === 'sort') {
        saveChoice({ site: a.site || '' });
      } else if (a.stype === 'season') {
        saveChoice({ season: seasons[b.index].season_number });
        refreshFilter();
        loadSeason(++token);
        return;
      } else if (a.stype === 'voice') {
        saveChoice({ voice: b.voice || '' });
      }
      refreshFilter();
      if (serial) drawEpisodes();
      else drawFilm();
    }

    /* ---------- Continue row ---------- */

    function watchedRow() {
      var head = tpl('shub_prestige_watched', {});
      var body = head.find('.online-prestige-watched__body');
      var w = watched();
      if (w) {
        if (w.season) body.append($('<span></span>').text(t('streamhub_season') + ' ' + w.season));
        if (w.episode) body.append($('<span></span>').text(t('streamhub_episode') + ' ' + w.episode));
        body.append($('<span></span>').text(w.title || ''));
      } else {
        body.append($('<span></span>').text(t('streamhub_nothing_watched')));
      }
      head.on('hover:enter', function () {
        var w2 = watched();
        if (!w2) return;
        if (serial) {
          for (var i = 0; i < episodes.length; i++) {
            if (episodes[i].episode_number === w2.episode && (choice.season || 1) === w2.season) return enterEpisode(episodes[i]);
          }
          if (w2.season && w2.season !== (choice.season || 1)) {
            saveChoice({ season: w2.season });
            refreshFilter();
            loadSeason(++token);
          }
        } else {
          for (var j = 0; j < filmStreams.length; j++) if (streamTitle(filmStreams[j]) === w2.title) return playFilm(filmStreams[j]);
        }
      });
      bindFocus(head);
      return head;
    }

    /* ---------- Cards ---------- */

    function card(entry) {
      var view = timelineView(entry.hash);
      var time = entry.time || (view && view.duration ? secondsToTime(view.duration) : '');
      var info = [];
      for (var i = 0; i < entry.info.length; i++) if (entry.info[i]) info.push('<span>' + esc(entry.info[i]) + '</span>');
      var el = tpl('shub_prestige_full', {
        title: esc(entry.title),
        time: esc(time),
        info: info.join('<span class="online-prestige-split">●</span>'),
        quality: esc(entry.quality || '')
      });
      var image = el.find('.online-prestige__img');
      var loader = el.find('.online-prestige__loader');
      function number() {
        if (!entry.number) return;
        image.append($('<div class="online-prestige__episode-number"></div>').text(entry.number < 10 ? '0' + entry.number : String(entry.number)));
      }
      var img = el.find('img')[0];
      if (entry.image && img) {
        img.onload = function () { image.addClass('online-prestige__img--loaded'); loader.remove(); number(); };
        img.onerror = function () { loader.remove(); number(); };
        img.src = entry.image;
      } else {
        loader.remove();
        number();
      }
      if (view && Lampa.Timeline.render) {
        try { el.find('.online-prestige__timeline').append(Lampa.Timeline.render(view)); } catch (e) {}
      }
      if (view && Number(view.percent) >= 90) image.append('<div class="online-prestige__viewed"><svg viewBox="0 0 24 24" fill="none"><path d="M4 12.5l5 5L20 6.5" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></div>');
      if (entry.dim) el.addClass('online-prestige--dim');
      bindFocus(el);
      return el;
    }

    /* ---------- Films ---------- */

    function loadFilm(tk) {
      loading(true);
      fetchStreams({ imdb: imdb, query: imdb ? '' : original, year: (movie.release_date || '').slice(0, 4), type: 'movie' }).then(function (list) {
        if (destroyed || tk !== token) return;
        filmStreams = list;
        remember(list);
        drawFilm();
      }, function (err) {
        if (destroyed || tk !== token) return;
        empty(err && err.message);
      });
    }

    function drawFilm() {
      var list = ordered(filmStreams.filter(function (s) { return !choice.site || s.site === choice.site; }));
      if (!list.length) return empty();
      reset();
      scroll.append(watchedRow());
      var h = hash(original);
      var image = tmdbImage(movie.backdrop_path || movie.poster_path, 'w300');
      var w = watched();
      for (var i = 0; i < list.length; i++) {
        (function (s) {
          var el = card({ title: s.voice, info: [s.site, s.player], quality: s.quality, image: image, hash: h });
          el.on('hover:enter', function () { playFilm(s); });
          if (!last && w && w.title === streamTitle(s)) last = el[0];
          scroll.append(el);
        })(list[i]);
      }
      loading(false);
    }

    function playFilm(s) {
      var view = timelineView(hash(original));
      var o = playObject(s, movie.title || movie.name || original, view);
      saveChoice({ site: choice.site, voice: s.voice });
      saveWatched({ title: streamTitle(s) });
      Lampa.Player.play(o);
      Lampa.Player.playlist([o]);
    }

    /* ---------- Series ---------- */

    function episodeHash(season, episode) {
      return hash([season, season > 10 ? ':' : '', episode, original].join(''));
    }

    function episodeQuery(season, episode) {
      return { imdb: imdb, query: imdb ? '' : original, season: season, episode: episode, type: 'series' };
    }

    function loadSeasons(tk) {
      loading(true);
      var need = [];
      need.push(movie.seasons && movie.seasons.length ? Promise.resolve({ seasons: movie.seasons }) : tmdb('tv/' + movie.id));
      need.push(imdb ? Promise.resolve({ imdb_id: imdb }) : tmdb('tv/' + movie.id + '/external_ids').catch(function () { return {}; }));
      Promise.all(need).then(function (r) {
        if (destroyed || tk !== token) return;
        imdb = r[1].imdb_id || '';
        seasons = (r[0].seasons || []).filter(function (s) { return s.season_number > 0; });
        if (!seasons.length) return empty();
        return cinemetaSeasons().then(function (cm) {
          if (destroyed || tk !== token) return;
          if (cm.length > seasons.length) {
            tmdbSeasonCount = seasons.length;
            var offset = 0;
            split = {};
            seasons = cm.map(function (c) {
              split[c.season] = offset;
              offset += c.count;
              return { season_number: c.season, episode_count: c.count };
            });
          }
          pickSeason(tk);
        });
      }).catch(function () {
        if (destroyed || tk !== token) return;
        empty(t('streamhub_error'));
      });
    }

    /* Cinemeta's regular seasons: [{season, count}] (count = its highest episode number). */
    function cinemetaSeasons() {
      if (!imdb) return Promise.resolve([]);
      return xhrJson('GET', 'https://v3-cinemeta.strem.io/meta/series/' + imdb + '.json', null, 8000).then(function (data) {
        var max = {};
        var videos = (data.meta && data.meta.videos) || [];
        for (var i = 0; i < videos.length; i++) {
          var v = videos[i];
          if (!v.season || !v.episode) continue;
          if (!max[v.season] || v.episode > max[v.season]) max[v.season] = v.episode;
        }
        var out = [];
        for (var k in max) if (max.hasOwnProperty(k)) out.push({ season: Number(k), count: max[k] });
        out.sort(function (a, b) { return a.season - b.season; });
        return out;
      }, function () { return []; });
    }

    function pickSeason(tk) {
      var known = false;
      for (var i = 0; i < seasons.length; i++) if (seasons[i].season_number === choice.season) known = true;
      if (!known) {
        var w = watched();
        choice.season = w && w.season ? w.season : seasons[0].season_number;
      }
      refreshFilter();
      loadSeason(tk);
    }

    /* Every TMDB episode of the show in order (regular seasons), for cutting at Cinemeta's counts. */
    function loadTmdbAll(count) {
      if (tmdbAll) return Promise.resolve(tmdbAll);
      var jobs = [];
      for (var n = 1; n <= count; n++) jobs.push(tmdb('tv/' + movie.id + '/season/' + n).catch(function () { return { episodes: [] }; }));
      return Promise.all(jobs).then(function (list) {
        tmdbAll = [];
        // Lampa cuts a long season itself and keeps the whole one in episodes_original.
        for (var i = 0; i < list.length; i++) tmdbAll = tmdbAll.concat(list[i].episodes_original || list[i].episodes || []);
        return tmdbAll;
      });
    }

    function loadSeason(tk) {
      loading(true);
      var season = choice.season || 1;
      if (split) {
        loadTmdbAll(tmdbSeasonCount).then(function (all) {
          if (destroyed || tk !== token) return;
          var count = 0;
          for (var i = 0; i < seasons.length; i++) if (seasons[i].season_number === season) count = seasons[i].episode_count;
          var offset = split[season] || 0;
          episodes = [];
          for (var e = 0; e < count; e++) {
            var src = all[offset + e] || {};
            episodes.push({ episode_number: e + 1, name: src.name || '', still_path: src.still_path, air_date: src.air_date, runtime: src.runtime });
          }
          drawEpisodes();
        }, function () {
          if (destroyed || tk !== token) return;
          empty(t('streamhub_error'));
        });
        return;
      }
      tmdb('tv/' + movie.id + '/season/' + season).then(function (data) {
        if (destroyed || tk !== token) return;
        episodes = data.episodes || [];
        drawEpisodes();
      }, function () {
        if (destroyed || tk !== token) return;
        empty(t('streamhub_error'));
      });
    }

    function aired(ep) {
      if (!ep.air_date) return true;
      return new Date(String(ep.air_date).replace(/-/g, '/')).getTime() <= Date.now();
    }

    function drawEpisodes() {
      var season = choice.season || 1;
      if (!episodes.length) return empty();
      reset();
      scroll.append(watchedRow());
      var w = watched();
      for (var i = 0; i < episodes.length; i++) {
        (function (ep) {
          var isAired = aired(ep);
          var date = '';
          try { date = ep.air_date ? Lampa.Utils.parseTime(ep.air_date).full : ''; } catch (e) { date = ep.air_date || ''; }
          var info = [isAired ? date : t('streamhub_not_aired') + (date ? ' · ' + date : '')];
          if (choice.voice) info.push(choice.voice);
          var el = card({
            title: ep.name || t('streamhub_episode') + ' ' + ep.episode_number,
            time: ep.runtime ? secondsToTime(ep.runtime * 60) : '',
            info: info,
            quality: choice.site || '',
            image: tmdbImage(ep.still_path, 'w300'),
            number: ep.episode_number,
            hash: episodeHash(season, ep.episode_number),
            dim: !isAired
          });
          if (isAired) {
            el.on('hover:enter', function () { enterEpisode(ep); });
            // A remote's focus on a card fetches its streams ahead, like lampa-ua.
            el.on('hover:focus', function () { fetchStreams(episodeQuery(season, ep.episode_number)).then(remember, function () {}); });
          }
          if (!last && w && w.season === season && w.episode === ep.episode_number) last = el[0];
          scroll.append(el);
        })(episodes[i]);
      }
      loading(false);
    }

    function enterEpisode(ep) {
      var season = choice.season || 1;
      loading(true);
      fetchStreams(episodeQuery(season, ep.episode_number)).then(function (list) {
        if (destroyed) return;
        loading(false);
        remember(list);
        if (!list.length) return noty(t('streamhub_empty'));
        var hit = matches(list);
        if (hit.length && (choice.site || choice.voice)) return playEpisode(ep, hit[0]);
        if (choice.voice) noty(t('streamhub_no_voice'));
        pickStream(ordered(list), function (s) { playEpisode(ep, s); });
      }, function (err) {
        loading(false);
        noty((err && err.message) || t('streamhub_error'));
      });
    }

    function pickStream(list, done) {
      var items = [];
      for (var i = 0; i < list.length; i++) {
        items.push({ title: list[i].voice, subtitle: [list[i].site, list[i].player, list[i].quality].filter(Boolean).join(' · '), stream: list[i] });
      }
      Lampa.Select.show({
        title: t('streamhub_streams'),
        items: items,
        onSelect: function (a) { done(a.stream); },
        onBack: function () { Lampa.Controller.toggle('content'); }
      });
    }

    function playEpisode(ep, s) {
      var season = choice.season || 1;
      saveChoice({ site: s.site, voice: s.voice });
      refreshFilter();
      saveWatched({ season: season, episode: ep.episode_number, title: streamTitle(s) });
      var title = (movie.name || movie.title || original) + ' · S' + season + 'E' + ep.episode_number;
      var first = playObject(s, title, timelineView(episodeHash(season, ep.episode_number)));
      // The rest of the season, resolved with the same site and voice when the player gets there.
      var playlist = [];
      for (var i = 0; i < episodes.length; i++) {
        var e = episodes[i];
        if (!aired(e)) continue;
        if (e.episode_number === ep.episode_number) { playlist.push(first); continue; }
        (function (e) {
          var cell = { title: (movie.name || original) + ' · S' + season + 'E' + e.episode_number, timeline: timelineView(episodeHash(season, e.episode_number)) };
          cell.url = function (call) {
            fetchStreams(episodeQuery(season, e.episode_number)).then(function (list) {
              var pick = matches(list)[0] || ordered(list)[0];
              if (pick) {
                var o = playObject(pick, cell.title);
                cell.url = o.url;
                if (o.subtitles) cell.subtitles = o.subtitles;
                if (o.headers) cell.headers = o.headers;
                saveWatched({ season: season, episode: e.episode_number, title: streamTitle(pick) });
              } else cell.url = '';
              call();
            }, function () { cell.url = ''; call(); });
          };
          playlist.push(cell);
        })(e);
      }
      Lampa.Player.play(first);
      Lampa.Player.playlist(playlist);
    }

    /* ---------- Lifecycle ---------- */

    this.create = function () {
      filter.onSelect = onFilterSelect;
      filter.onBack = function () { self.start(); };
      try {
        filter.render().find('.filter--search').remove();
        filter.render().find('.filter--sort span').text(t('streamhub_source'));
        filter.render().find('.filter--filter span').text(t('streamhub_filter'));
      } catch (e) {}
      files.render().addClass('shub_online');
      try { scroll.body().addClass('torrent-list'); } catch (e2) {}
      files.appendHead(filter.render());
      files.appendFiles(scroll.render());
      try { scroll.minus(files.render().find('.explorer__files-head')); } catch (e3) {}
      refreshFilter();
      var tk = ++token;
      if (serial) loadSeasons(tk);
      else loadFilm(tk);
      return this.render();
    };

    this.start = function () {
      try { if (Lampa.Activity.active().activity !== self.activity) return; } catch (e) {}
      try { Lampa.Background.immediately(Lampa.Utils.cardImgBackgroundBlur(movie)); } catch (e2) {}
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
        down: function () { if (nav) nav.move('down'); },
        right: function () {
          if (nav && nav.canmove('right')) nav.move('right');
          else filter.show(t('streamhub_filter'), 'filter');
        },
        left: function () {
          if (nav && nav.canmove('left')) nav.move('left');
          else Lampa.Controller.toggle('menu');
        },
        back: self.back
      });
      Lampa.Controller.toggle('content');
    };

    this.back = function () { Lampa.Activity.backward(); };
    this.pause = function () {};
    this.stop = function () {};
    this.render = function () { return files.render(); };
    this.destroy = function () {
      destroyed = true;
      token++;
      try { filter.destroy(); } catch (e) {}
      try { files.destroy(); } catch (e2) {}
      try { scroll.destroy(); } catch (e3) {}
    };
  }

  /* ---------- Button on the card ---------- */

  function addButton(e) {
    try {
      var render = e.object.activity.render();
      if (!render || render.find('.view--streamhub').length) return;
      var movie = (e.data && e.data.movie) || {};
      var btn = $('<div class="full-start__button selector view--streamhub"></div>');
      btn.attr('data-subtitle', 'StreamHub ' + VERSION);
      btn.append($(BUTTON_ICON));
      btn.append($('<span></span>').text(t('streamhub_title')));
      btn.on('hover:enter', function () {
        Lampa.Activity.push({
          url: '',
          title: t('streamhub_title'),
          component: COMPONENT,
          search_one: movie.title || movie.name || '',
          search_two: movie.original_title || movie.original_name || '',
          movie: movie,
          page: 1
        });
      });
      // Next to the other online buttons, else after torrents; other buttons are left alone.
      var online = render.find('.view--online, .view--ua-sources').last();
      var torrent = render.find('.view--torrent').first();
      var buttons = render.find('.full-start-new__buttons, .full-start__buttons').first();
      if (online.length) online.after(btn);
      else if (torrent.length) torrent.after(btn);
      else if (buttons.length) buttons.append(btn);
      else return;
      try { if (Lampa.Controller.enabled().name === 'full_start') Lampa.Controller.toggle('full_start'); } catch (err) {}
    } catch (e2) {}
  }

  function boot() {
    if (!$('#shub_style').length) $('body').append($(CSS));
    try { Lampa.Lang.add(STRINGS); } catch (e) {}
    Lampa.Component.add(COMPONENT, Component);
    try { addSettings(); } catch (e2) {}
    Lampa.Listener.follow('full', function (e) {
      if (e.type === 'complite') addButton(e);
    });
  }

  if (window.appready) boot();
  else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') boot(); });
})();
