/* Український вихід для рушія на сервері.
   UASerials, UAKino, Eneyida і ембед HDVB (hdvbua.pro/embed/…) показують сторінки й плеєр лише
   українським IP, тож запити до них ідуть через HTTP-проксі UA_PROXY_URL (CONNECT-тунель
   на net/tls, без npm). Решта — напряму, як і раніше. Відео (CDN sNN.hdvbua.pro, Ashdi, Moon)
   через проксі не ходить: сервер віддає клієнту лише посилання, а ліміт трафіку проксі ~100 ГБ.
   Якщо інший хост відповів напряму 403 — одна спроба через проксі; рішення кешується по хосту
   на годину (і вдале, і невдале, щоб не ганяти проксі марно).
   Підключення: require('./egress').install(process.env.UA_PROXY_URL) — підміняє global.fetch. */
'use strict';

var http = require('http');
var https = require('https');
var tls = require('tls');
var http2 = require('http2');
var zlib = require('zlib');

var HOUR = 3600 * 1000;
/* Сторінки й плеєри, яким потрібен український IP. hdvb — лише апекс (ембед), не CDN sNN.* */
var UA_HOSTS = /(^|\.)(uaserials|uakino|eneyida)\.[a-z]+$|^(www\.)?hdvb[a-z0-9-]*\.[a-z]+$/i;
/* Куди повторювати через проксі не варто: API назв і медіа. */
var NO_RETRY = /(^|\.)(themoviedb\.org|strem\.io|wikidata\.org|kitsu\.(io|app)|mooncdn\.wtf)$/i;
var MEDIA = /\.(ts|m4s|mp4|m4a|aac|m3u8|vtt|srt|jpe?g|png|webp|gif)(\?|$)/i;

var proxy = null;
var nativeFetch = null;
var decided = new Map(); /* хост → { ua: true|false, until } */
var stats = { tunneled: 0, retried: 0, retryOk: 0 };

function parseProxy(u) {
  var p = new URL(u);
  return {
    host: p.hostname,
    port: Number(p.port) || 80,
    auth: p.username ? 'Basic ' + Buffer.from(decodeURIComponent(p.username) + ':' + decodeURIComponent(p.password)).toString('base64') : ''
  };
}

function headerObject(h) {
  var out = {};
  if (!h) return out;
  if (typeof h.forEach === 'function' && !Array.isArray(h)) {
    h.forEach(function (v, k) { out[k] = v; });
    return out;
  }
  var k;
  for (k in h) if (Object.prototype.hasOwnProperty.call(h, k)) out[k] = h[k];
  return out;
}

function decode(buf, enc) {
  enc = String(enc || '').toLowerCase();
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buf);
    if (enc === 'deflate') return zlib.inflateSync(buf);
    if (enc === 'br') return zlib.brotliDecompressSync(buf);
  } catch (e) {}
  return buf;
}

function abortError() {
  var e = new Error('This operation was aborted');
  e.name = 'AbortError';
  return e;
}

/* fetch-подібний запит через CONNECT-тунель; редиректи — до 5. */
function tunnelFetch(url, init, depth) {
  init = init || {};
  depth = depth || 0;
  stats.tunneled++;
  return new Promise(function (resolve, reject) {
    var target = new URL(url);
    var secure = target.protocol === 'https:';
    var port = Number(target.port) || (secure ? 443 : 80);
    /* Заголовки в тому ж порядку й складі, що й у вбудованого fetch (undici): інакше
       Cloudflare на UAKino відповідає «Just a moment…» (403). */
    var given = headerObject(init.headers);
    var lower = {};
    Object.keys(given).forEach(function (k) { lower[k.toLowerCase()] = k; });
    var headers = { host: target.host, connection: 'keep-alive' };
    Object.keys(given).forEach(function (k) {
      if (!/^(host|connection|content-length)$/i.test(k)) headers[k] = given[k];
    });
    if (!lower.accept) headers.accept = '*/*';
    if (!lower['accept-language']) headers['accept-language'] = '*';
    if (!lower['sec-fetch-mode']) headers['sec-fetch-mode'] = 'cors';
    if (!lower['user-agent']) headers['user-agent'] = 'node';
    if (!lower['accept-encoding']) headers['accept-encoding'] = 'gzip, deflate';
    var body = init.body === undefined || init.body === null ? null : Buffer.from(typeof init.body === 'string' ? init.body : init.body);
    if (body) headers['content-length'] = String(body.length);
    var done = false;
    var sockets = [];
    var h2session = null;
    function fail(e) {
      if (done) return;
      done = true;
      /* h2: закриваємо сесію, а TLS і сокет — уже після її закриття (інакше Node падає). */
      if (h2session) {
        try { h2session.destroy(); } catch (x) {}
      } else sockets.forEach(function (s) { try { s.destroy(); } catch (x) {} });
      reject(e);
    }
    if (init.signal) {
      if (init.signal.aborted) return fail(abortError());
      init.signal.addEventListener('abort', function () { fail(abortError()); });
    }
    var connectHeaders = { Host: target.hostname + ':' + port };
    if (proxy.auth) connectHeaders['Proxy-Authorization'] = proxy.auth;
    var creq = http.request({ host: proxy.host, port: proxy.port, method: 'CONNECT', path: target.hostname + ':' + port, headers: connectHeaders });
    creq.setTimeout(15000, function () { fail(new Error('UA-проксі не відповів')); });
    /* Без адреси проксі в тексті: помилка може дійти до клієнта через API. */
    creq.on('error', function (e) { fail(new Error('UA-проксі недоступний' + (e && e.code ? ' (' + e.code + ')' : ''))); });
    /* Відповідь (HTTP/1.1 чи HTTP/2) → Response; редирект — наступним запитом. */
    function finish(status, rawHeaders, chunks) {
      if (done) return;
      if (!h2session) sockets.forEach(function (s) { try { s.destroy(); } catch (x) {} });
      var loc = rawHeaders.location;
      if (loc && [301, 302, 303, 307, 308].indexOf(status) >= 0 && depth < 5) {
        done = true;
        var next = new URL(loc, url).toString();
        var again = Object.assign({}, init);
        if (status === 303 || ((status === 301 || status === 302) && (init.method || 'GET') !== 'GET')) {
          again.method = 'GET';
          delete again.body;
        }
        /* Редирект на інший хост — уже звичайним маршрутом (напряму або через проксі). */
        var host = new URL(next).hostname;
        resolve(needsUa(host) ? tunnelFetch(next, again, depth + 1) : routedFetch(next, again));
        return;
      }
      var h = new Headers();
      Object.keys(rawHeaders).forEach(function (k) {
        if (k.charAt(0) === ':' || k === 'content-encoding' || k === 'content-length' || k === 'transfer-encoding') return;
        var v = rawHeaders[k];
        if (Array.isArray(v)) v.forEach(function (x) { h.append(k, x); });
        else h.set(k, String(v));
      });
      var buf = decode(Buffer.concat(chunks), rawHeaders['content-encoding']);
      var out = new Response(status === 204 || status === 304 ? null : buf, { status: status, headers: h });
      Object.defineProperty(out, 'url', { value: url });
      done = true;
      resolve(out);
    }
    function viaHttp1(conn) {
      var lib = secure ? https : http;
      var req = lib.request({
        host: target.hostname,
        port: port,
        method: init.method || 'GET',
        path: target.pathname + target.search,
        headers: headers,
        /* Без agent: лише так http.request бере createConnection (agent:false його ігнорує). */
        createConnection: function () { return conn; }
      });
      req.setTimeout(20000, function () { fail(new Error('Час очікування вичерпано (UA-проксі)')); });
      req.on('error', fail);
      req.on('response', function (resp) {
        var chunks = [];
        resp.on('data', function (c) { chunks.push(c); });
        resp.on('error', fail);
        resp.on('end', function () { finish(resp.statusCode, resp.headers, chunks); });
      });
      if (body) req.write(body);
      req.end();
    }
    /* HTTP/2: Cloudflare на UAKino пропускає h2, а HTTP/1.1 через той самий IP — «Just a moment…». */
    function viaHttp2(conn) {
      var session = http2.connect(target.origin, { createConnection: function () { return conn; } });
      h2session = session;
      session.on('error', fail);
      session.on('close', function () {
        try { conn.end(); } catch (x) {}
      });
      var h2 = { ':method': init.method || 'GET', ':path': target.pathname + target.search };
      Object.keys(headers).forEach(function (k) {
        if (!/^(host|connection|keep-alive|transfer-encoding|upgrade|proxy-connection)$/i.test(k)) h2[k.toLowerCase()] = headers[k];
      });
      var stream = session.request(h2);
      var status = 0;
      var got = {};
      var chunks = [];
      stream.setTimeout(20000, function () { fail(new Error('Час очікування вичерпано (UA-проксі)')); });
      stream.on('response', function (hh) {
        status = Number(hh[':status']) || 0;
        got = hh;
      });
      stream.on('data', function (c) { chunks.push(c); });
      stream.on('error', fail);
      stream.on('end', function () {
        finish(status, got, chunks);
        try { session.close(); } catch (e) {}
      });
      if (body) stream.write(body);
      stream.end();
    }
    creq.on('connect', function (res, socket) {
      sockets.push(socket);
      if (res.statusCode !== 200) return fail(new Error('UA-проксі: CONNECT ' + res.statusCode));
      if (!secure) return viaHttp1(socket);
      var conn = tls.connect({ socket: socket, servername: target.hostname, ALPNProtocols: ['h2', 'http/1.1'] }, function () {
        if (conn.alpnProtocol === 'h2') viaHttp2(conn);
        else viaHttp1(conn);
      });
      sockets.push(conn);
      conn.on('error', fail);
    });
    creq.end();
  });
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch (e) {
    return '';
  }
}

function needsUa(host) {
  if (!proxy || !host) return false;
  if (UA_HOSTS.test(host)) return true;
  var d = decided.get(host);
  return !!(d && d.ua && d.until > Date.now());
}

function routedFetch(input, init) {
  var url = typeof input === 'string' ? input : (input && input.url) || String(input);
  if (!proxy || !/^https?:/i.test(url)) return nativeFetch(input, init);
  var host = hostOf(url);
  if (needsUa(host)) return tunnelFetch(url, init);
  return nativeFetch(input, init).then(function (r) {
    if (r.status !== 403 || NO_RETRY.test(host) || MEDIA.test(url)) return r;
    var d = decided.get(host);
    if (d && d.until > Date.now()) return r;
    stats.retried++;
    return tunnelFetch(url, init).then(function (r2) {
      decided.set(host, { ua: r2.ok, until: Date.now() + HOUR });
      if (r2.ok) {
        stats.retryOk++;
        console.log('egress: ' + host + ' дав 403 напряму — на годину через український вихід');
        return r2;
      }
      return r;
    }, function () {
      return r;
    });
  });
}

/* Хости джерела (основний, дзеркала) — через проксі на годину: для гео-відмови рівня сторінки
   («лише трейлер»), яку видно вже після розбору, а не з HTTP-статусу. */
function preferUa(hosts) {
  if (!proxy) return false;
  var changed = false;
  hosts.forEach(function (h) {
    h = String(h || '').toLowerCase();
    if (!h || UA_HOSTS.test(h)) return;
    var d = decided.get(h);
    if (d && d.until > Date.now()) return;
    decided.set(h, { ua: true, until: Date.now() + HOUR });
    changed = true;
  });
  return changed;
}

function install(url) {
  if (!url || proxy) return !!proxy;
  proxy = parseProxy(url);
  nativeFetch = global.fetch;
  global.fetch = routedFetch;
  return true;
}

module.exports = {
  install: install,
  enabled: function () { return !!proxy; },
  needsUa: needsUa,
  preferUa: preferUa,
  stats: stats,
  /* Для діагностики: запит через український вихід незалежно від хоста. */
  tunnelFetch: function (url, init) { return tunnelFetch(url, init); },
  UA_HOSTS: UA_HOSTS
};
