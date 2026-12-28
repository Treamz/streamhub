import { QUALITY_GROUPS, type AddonConfig } from './config.js';

export interface PageProvider {
  id: string;
  name: string;
  sources: Array<{ id: string; name: string; description?: string; anime?: boolean }>;
}

export interface PageCatalog {
  id: string;
  type: string;
  name: string;
  /** Only answers a search (Stremio shows it in search results, not on the board). */
  search?: boolean;
}

export interface PageState {
  name: string;
  version: string;
  logo?: string;
  providers: PageProvider[];
  catalogs: PageCatalog[];
  config: AddonConfig;
}

const QUALITY_LABELS: Record<string, string> = {
  '2160p': '4K',
  '1080p': '1080p',
  '720p': '720p',
  '480p': '480p і нижче',
  unknown: 'Без позначки',
};

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const STYLE = `
:root{color-scheme:dark;--bg:#0b0b12;--card:rgba(255,255,255,.045);--line:rgba(255,255,255,.08);--text:#f2f1f7;--muted:#a09db2;--accent:#8b6cff;--blue:#5b8cff;--ok:#3ddc97;--bad:#ff6b81}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
body::before{content:"";position:fixed;inset:0;z-index:-1;background:radial-gradient(60rem 40rem at 10% -10%,rgba(139,108,255,.22),transparent 60%),radial-gradient(50rem 36rem at 110% 10%,rgba(91,140,255,.18),transparent 60%)}
main{max-width:720px;margin:0 auto;padding:28px 18px 140px}
header{display:flex;gap:14px;align-items:center;margin-bottom:22px}
header img{width:56px;height:56px;border-radius:14px}
.logo{width:56px;height:56px;border-radius:14px;background:linear-gradient(135deg,var(--accent),var(--blue));display:grid;place-items:center;font-weight:800;font-size:22px}
h1{margin:0;font-size:26px;font-weight:800;letter-spacing:-.01em}
.pills{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}
.pill{font-size:12px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:2px 9px}
section{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 16px 18px;margin-bottom:14px}
h2{margin:0 0 4px;font-size:15px;font-weight:700}
.hint{margin:0 0 12px;color:var(--muted);font-size:13px}
.group{margin-top:12px}
.group-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;color:var(--muted);font-size:13px}
.link{background:none;border:0;color:var(--blue);font:inherit;font-size:13px;cursor:pointer;padding:0}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);background:rgba(255,255,255,.03);color:var(--text);border-radius:999px;padding:7px 13px;font:inherit;font-size:14px;cursor:pointer}
.chip .dot{width:8px;height:8px;border-radius:50%;background:var(--muted);opacity:.5}
.chip[aria-pressed=true]{border-color:rgba(139,108,255,.6);background:rgba(139,108,255,.14)}
.chip[aria-pressed=true] .dot{background:var(--ok);opacity:1}
.chip.hide[aria-pressed=true]{border-color:rgba(255,107,129,.55);background:rgba(255,107,129,.12);text-decoration:line-through;color:#ffc2cc}
.chip.hide[aria-pressed=true] .dot{background:var(--bad)}
.chip small{color:var(--muted);font-size:12px}
.row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:9px 0;border-top:1px solid var(--line)}
.row:first-of-type{border-top:0}
.row span small{display:block;color:var(--muted);font-size:12px}
.switch{position:relative;width:44px;height:26px;flex:none}
.switch input{opacity:0;width:0;height:0}
.switch i{position:absolute;inset:0;border-radius:999px;background:rgba(255,255,255,.14);transition:.2s;cursor:pointer}
.switch i::after{content:"";position:absolute;left:3px;top:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:.2s}
.switch input:checked+i{background:var(--accent)}
.switch input:checked+i::after{transform:translateX(18px)}
select{width:100%;background:rgba(255,255,255,.05);color:var(--text);border:1px solid var(--line);border-radius:10px;padding:10px 12px;font:inherit}
.bar{position:fixed;left:0;right:0;bottom:0;padding:14px 18px calc(14px + env(safe-area-inset-bottom));background:linear-gradient(to top,var(--bg) 60%,transparent)}
.bar-inner{max-width:720px;margin:0 auto;display:flex;gap:8px}
.btn{flex:1;text-align:center;text-decoration:none;border-radius:12px;padding:13px 10px;font-weight:700;color:var(--text);border:1px solid var(--line);background:rgba(255,255,255,.06);cursor:pointer;font:inherit;font-weight:700}
.btn.primary{flex:2;border:0;background:linear-gradient(135deg,var(--accent),var(--blue))}
.warn{color:var(--bad);font-size:13px;margin-top:8px;display:none}
code{word-break:break-all;color:var(--muted);font-size:12px}
`;

export function renderConfigurePage(state: PageState): string {
  const cfg = state.config;
  const sourceOn = (id: string) => !cfg.sources || cfg.sources.includes(id);
  const catalogOn = (c: PageCatalog) => !cfg.catalogs || cfg.catalogs.includes(c.id);

  const providerBlocks = state.providers
    .filter((p) => p.sources.length)
    .map((p) => `
      <div class="group" data-provider="${esc(p.id)}">
        <div class="group-head"><span>${esc(p.name)}</span><button class="link" type="button" data-all="${esc(p.id)}">усі / жодного</button></div>
        <div class="chips">${p.sources.map((s) => `
          <button class="chip" type="button" data-source="${esc(s.id)}" aria-pressed="${sourceOn(s.id)}" title="${esc(s.description ?? '')}">
            <span class="dot"></span>${esc(s.name)}${s.anime ? ' <small>аніме</small>' : ''}
          </button>`).join('')}
        </div>
      </div>`).join('');

  const catalogRows = state.catalogs.map((c) => `
      <label class="row"><span>${esc(c.name)}<small>${c.type === 'movie' ? 'Фільми' : 'Серіали'}${c.search ? ' · пошук' : ''}</small></span>
        <span class="switch"><input type="checkbox" data-catalog="${esc(c.id)}" ${catalogOn(c) ? 'checked' : ''}><i></i></span>
      </label>`).join('');

  const qualityChips = QUALITY_GROUPS.map((q) => `
      <button class="chip hide" type="button" data-quality="${q}" aria-pressed="${cfg.qualityFilter.includes(q)}"><span class="dot"></span>${QUALITY_LABELS[q]}</button>`).join('');

  const pageData = {
    sources: state.providers.flatMap((p) => p.sources.map((s) => s.id)),
    catalogs: state.catalogs.map((c) => c.id),
    realdebrid: cfg.realdebrid ?? '',
  };

  return `<!doctype html>
<html lang="uk"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(state.name)} — налаштування</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${STYLE}</style>
</head><body><main>
<header>
  ${state.logo ? `<img src="${esc(state.logo)}" alt="">` : '<div class="logo">S</div>'}
  <div><h1>${esc(state.name)}</h1>
  <div class="pills"><span class="pill">v${esc(state.version)}</span><span class="pill">Фільми</span><span class="pill">Серіали</span><span class="pill">Аніме</span></div></div>
</header>

<section>
  <h2>Джерела</h2>
  <p class="hint">Звідки шукати потоки. Вимкнені джерела не опитуються.</p>
  ${providerBlocks || '<p class="hint">Джерела зараз недоступні.</p>'}
  <p class="warn" id="no-sources">Увімкніть хоча б одне джерело.</p>
</section>

<section>
  <h2>Каталоги</h2>
  <p class="hint">Рядки на головній і в пошуку Stremio.</p>
  ${catalogRows}
</section>

<section>
  <h2>Якість</h2>
  <p class="hint">Натисніть, щоб приховати потоки цієї якості.</p>
  <div class="chips">${qualityChips}</div>
</section>

<section>
  <h2>Сортування</h2>
  <select id="sort">
    <option value="source" ${cfg.sort === 'source' ? 'selected' : ''}>За джерелом (як віддають провайдери)</option>
    <option value="quality" ${cfg.sort === 'quality' ? 'selected' : ''}>За якістю, найкраща вгорі</option>
  </select>
</section>

<section>
  <h2>Посилання</h2>
  <p class="hint">Адреса маніфесту з цими налаштуваннями.</p>
  <code id="url"></code>
</section>
</main>

<div class="bar"><div class="bar-inner">
  <a class="btn primary" id="install" href="#">Встановити</a>
  <button class="btn" id="copy" type="button">Копіювати</button>
  <a class="btn" id="web" href="#" target="_blank" rel="noopener">Web</a>
</div></div>

<script>
(function () {
  var data = ${JSON.stringify(pageData).replace(/</g, '\\u003c')};
  var $ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };
  function toggle(el) { el.setAttribute('aria-pressed', el.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); update(); }
  $('[data-source],[data-quality]').forEach(function (el) { el.addEventListener('click', function () { toggle(el); }); });
  $('[data-all]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var chips = $('[data-provider="' + btn.dataset.all + '"] [data-source]');
      var anyOff = chips.some(function (c) { return c.getAttribute('aria-pressed') !== 'true'; });
      chips.forEach(function (c) { c.setAttribute('aria-pressed', anyOff ? 'true' : 'false'); });
      update();
    });
  });
  $('[data-catalog]').forEach(function (el) { el.addEventListener('change', update); });
  document.getElementById('sort').addEventListener('change', update);

  function config() {
    var parts = [];
    var sources = $('[data-source]').filter(function (c) { return c.getAttribute('aria-pressed') === 'true'; }).map(function (c) { return c.dataset.source; });
    if (sources.length !== data.sources.length) parts.push('sources=' + sources.join(','));
    var catalogs = $('[data-catalog]').filter(function (c) { return c.checked; }).map(function (c) { return c.dataset.catalog; });
    if (catalogs.length !== data.catalogs.length) parts.push('catalogs=' + (catalogs.length ? catalogs.join(',') : 'none'));
    var hidden = $('[data-quality]').filter(function (c) { return c.getAttribute('aria-pressed') === 'true'; }).map(function (c) { return c.dataset.quality; });
    if (hidden.length) parts.push('qualityfilter=' + hidden.join(','));
    var sort = document.getElementById('sort').value;
    if (sort !== 'source') parts.push('sort=' + sort);
    if (data.realdebrid) parts.push('realdebrid=' + data.realdebrid);
    return { text: parts.join('|'), sources: sources.length };
  }

  function update() {
    var c = config();
    document.getElementById('no-sources').style.display = c.sources ? 'none' : 'block';
    var url = location.origin + (c.text ? '/' + encodeURIComponent(c.text) : '') + '/manifest.json';
    document.getElementById('url').textContent = url;
    var install = document.getElementById('install');
    install.href = c.sources ? 'stremio://' + url.replace(/^https?:\\/\\//, '') : '#';
    install.style.opacity = c.sources ? '1' : '.5';
    document.getElementById('web').href = 'https://web.stremio.com/#/addons?addon=' + encodeURIComponent(url);
  }

  document.getElementById('copy').addEventListener('click', function () {
    var url = document.getElementById('url').textContent;
    var btn = this;
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () {
      btn.textContent = 'Скопійовано';
    }, function () {
      window.prompt('Скопіюйте адресу', url);
    }).then(function () { setTimeout(function () { btn.textContent = 'Копіювати'; }, 1500); });
  });
  update();
})();
</script>
</body></html>`;
}
