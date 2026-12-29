import { useEffect, useMemo, useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  Copy01Icon,
  Delete02Icon,
  DragDropVerticalIcon,
  Globe02Icon,
  Search01Icon,
  Tick02Icon,
} from '@hugeicons/core-free-icons';

import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassTabs } from '@/components/liquid-glass';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { CATALOG_TEXT, PROVIDER_TEXT, LANGS, LANG_FLAG, LANG_SHORT, SOURCE_TEXT, TEXT, fill, langName, pickLang, saveLang, type Lang } from './i18n';

type Provider = PageState['providers'][number];
type Source = Provider['sources'][number];
type Kind = 'movie' | 'series' | 'anime';
type Catalog = PageState['catalogs'][number];
interface Module {
  url: string;
  key?: string;
  ns?: string;
  error?: string;
}

export interface PageState {
  name: string;
  version: string;
  logo?: string;
  modules?: Module[];
  providers: Array<{
    id: string;
    name: string;
    module?: boolean;
    sources: Array<{ id: string; name: string; description?: string; anime?: boolean; languages?: string[]; kinds?: Kind[]; defaultOff?: boolean }>;
  }>;
  catalogs: Array<{ id: string; type: string; name: string; search?: boolean }>;
  config: { sources?: string[]; order?: string[]; catalogs?: string[]; qualityFilter: string[]; sort: 'source' | 'quality'; realdebrid?: string; stored?: string };
  qualityGroups: string[];
}

const QUALITY_LABEL: Record<string, string> = { '2160p': '4K', '1080p': '1080p', '720p': '720p' };
const GREEN = '#34c759';

const KINDS: Kind[] = ['movie', 'series', 'anime'];
/** A group with more sources than this starts collapsed. */
const OPEN_MAX = 12;
/** The priority list shows this many until "Show all". */
const PRIORITY_SHOWN = 10;

const kindsOf = (s: Source): Kind[] => (s.kinds?.length ? s.kinds : s.anime ? ['anime'] : []);
/** The sources Core asks when the config names none: all but the ones off by default. */
const defaultSet = (list: Provider[]) => list.flatMap((p) => p.sources.filter((s) => !s.defaultOff).map((s) => s.id));

/**
 * `order=`: the shortest list of source ids that, with the unlisted ones after it in the default
 * order (as the adapter reads it), gives the enabled sources in the user's order; '' = default.
 */
function orderParam(order: string[], defaults: string[], enabled: Set<string>): string {
  const mine = order.filter((id) => enabled.has(id));
  const base = defaults.filter((id) => enabled.has(id));
  for (let k = 0; k <= mine.length; k++) {
    const head = mine.slice(0, k);
    const rest = base.filter((id) => !head.includes(id));
    if ([...head, ...rest].every((id, i) => id === mine[i])) return head.join(',');
  }
  return mine.join(',');
}

/** The manifest config segment, defaults left out (same rules as src/config.ts serializeConfig). */
function configSegment(state: PageState, providerList: Provider[], catalogList: Catalog[], sources: Set<string>, order: string[], catalogs: Set<string>, hidden: Set<string>, sort: string) {
  const allSources = providerList.flatMap((p) => p.sources.map((s) => s.id));
  const defaults = new Set(defaultSet(providerList));
  const parts: string[] = [];
  const sameAsDefault = sources.size === defaults.size && [...sources].every((id) => defaults.has(id));
  if (!sameAsDefault) parts.push(`sources=${allSources.filter((id) => sources.has(id)).join(',')}`);
  const ordered = orderParam(order, allSources, sources);
  if (ordered) parts.push(`order=${ordered}`);
  // Ids, not rows: "streamhub-any" is both the Movies and the Series search.
  const catalogIds = [...new Set(catalogList.map((c) => c.id))];
  if (catalogIds.some((id) => !catalogs.has(id))) {
    const on = catalogIds.filter((id) => catalogs.has(id));
    parts.push(`catalogs=${on.length ? on.join(',') : 'none'}`);
  }
  const off = state.qualityGroups.filter((q) => hidden.has(q));
  if (off.length) parts.push(`qualityfilter=${off.join(',')}`);
  if (sort !== 'source') parts.push(`sort=${sort}`);
  if (state.config.realdebrid) parts.push(`realdebrid=${state.config.realdebrid}`);
  return parts.join('|');
}

function Panel({ title, hint, children, aside }: { title: string; hint?: string; children?: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="rounded-3xl border border-white/10 bg-neutral-950/55 p-4 sm:p-5">
      <div className={`flex min-h-10 flex-wrap items-center justify-between gap-3 ${children ? 'mb-3' : ''}`}>
        <div>
          <h2 className="text-[15px] font-semibold text-white">{title}</h2>
          {hint && <p className="mt-0.5 text-[13px] text-neutral-400">{hint}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Row({ title, detail, control }: { title: React.ReactNode; detail?: React.ReactNode; control: React.ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 border-t border-white/[0.07] py-2 first:border-t-0">
      <div className="min-w-0">
        <div className="truncate text-[14px] font-medium text-neutral-100">{title}</div>
        {detail && <div className="truncate text-[12px] text-neutral-400">{detail}</div>}
      </div>
      <div className="flex flex-none items-center">{control}</div>
    </div>
  );
}

export function App({ state }: { state: PageState }) {
  const [lang, setLang] = useState<Lang>(pickLang);
  const T = TEXT[lang];
  const cfg = state.config;
  const allSources = state.providers.flatMap((p) => p.sources.map((s) => s.id));
  // The user's modules add providers (with their sources) and catalogs to the lists.
  const [providerList, setProviderList] = useState<Provider[]>(state.providers);
  const [catalogList, setCatalogList] = useState<Catalog[]>(state.catalogs);
  const [modules, setModules] = useState<Module[]>(state.modules ?? []);
  const [draft, setDraft] = useState({ url: '', key: '' });
  const [checking, setChecking] = useState(false);
  const [moduleError, setModuleError] = useState('');
  const [savedId, setSavedId] = useState<{ for: string; id: string } | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  const [sources, setSources] = useState(() => new Set(cfg.sources ? allSources.filter((id) => cfg.sources!.includes(id)) : defaultSet(state.providers)));
  // Every source id, highest priority first: `order=` first, the rest in the default order.
  const [order, setOrder] = useState<string[]>(() => [...(cfg.order ?? []).filter((id) => allSources.includes(id)), ...allSources.filter((id) => !cfg.order?.includes(id))]);
  const [query, setQuery] = useState('');
  const [langFilter, setLangFilter] = useState<Set<string>>(() => new Set());
  const [kindFilter, setKindFilter] = useState<Set<Kind>>(() => new Set());
  const [onlyOn, setOnlyOn] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [priorityAll, setPriorityAll] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const priorityRows = useRef(new Map<string, HTMLElement>());
  const dragMoveRef = useRef<(id: string, clientY: number) => void>(() => {});
  const [catalogs, setCatalogs] = useState(() => new Set(state.catalogs.map((c) => c.id).filter((id) => !cfg.catalogs || cfg.catalogs.includes(id))));
  const [hidden, setHidden] = useState(() => new Set(cfg.qualityFilter));
  const [sort, setSort] = useState<string>(cfg.sort);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = `${state.name} — ${T.title}`;
  }, [lang, state.name, T.title]);

  const flip = (set: Set<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };

  const segment = configSegment(state, providerList, catalogList, sources, order, catalogs, hidden, sort);
  // With modules the settings are saved on the server and the link carries only their id.
  const saveKey = modules.length ? JSON.stringify({ config: segment, modules: modules.map((m) => ({ url: m.url, ...(m.key ? { key: m.key } : {}) })) }) : '';
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!saveKey || savedId?.for === saveKey) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      fetch('/configure/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: saveKey })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((d: { id: string }) => {
          setSavedId({ for: saveKey, id: d.id });
          setSaveFailed(false);
        })
        .catch(() => setSaveFailed(true));
    }, 350);
    return () => clearTimeout(saveTimer.current);
  }, [saveKey, savedId]);
  const saving = Boolean(saveKey) && savedId?.for !== saveKey;
  const linkSegment = saveKey ? (savedId?.for === saveKey ? `c=${savedId.id}` : '') : segment;
  // `c=<id>` stays readable; other settings are encoded (they hold `|` and `,`).
  const url = `${location.origin}${linkSegment ? `/${linkSegment.startsWith('c=') ? linkSegment : encodeURIComponent(linkSegment)}` : ''}/manifest.json`;
  const none = providerList.every((p) => p.sources.every((s) => !sources.has(s.id))) && !providerList.some((p) => p.module && !p.sources.length);

  const addModule = async () => {
    setModuleError('');
    if (modules.length >= 5) return setModuleError(T.moduleMax);
    setChecking(true);
    try {
      const res = await fetch('/configure/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: draft.url.trim(), ...(draft.key.trim() ? { key: draft.key.trim() } : {}) }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string; url?: string; ns?: string; providers?: Provider[]; catalogs?: Array<Catalog & { extra?: Array<{ name: string; isRequired?: boolean }> }> };
      if (!data.ok || !data.ns) return setModuleError(data.error ?? 'error');
      if (modules.some((m) => m.ns === data.ns)) return setModuleError(T.moduleDup);
      const added = (data.providers ?? []).map((p) => ({ ...p, module: true }));
      const addedCatalogs = (data.catalogs ?? []).map((c) => ({ id: c.id, type: c.type, name: c.name, search: (c.extra ?? []).some((e) => e.name === 'search' && e.isRequired) }));
      setModules((list) => [...list, { url: data.url ?? draft.url.trim(), key: draft.key.trim() || undefined, ns: data.ns }]);
      setProviderList((list) => [...list, ...added]);
      setCatalogList((list) => [...list, ...addedCatalogs]);
      setSources((set) => new Set([...set, ...added.flatMap((p) => p.sources.filter((x) => !x.defaultOff).map((x) => x.id))]));
      setOrder((list) => [...list, ...added.flatMap((p) => p.sources.map((x) => x.id)).filter((id) => !list.includes(id))]);
      setCatalogs((set) => new Set([...set, ...addedCatalogs.map((c) => c.id)]));
      setDraft({ url: '', key: '' });
    } catch (err) {
      setModuleError((err as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const removeModule = (m: Module) => {
    const ns = m.ns;
    setModules((list) => list.filter((x) => x !== m));
    if (!ns) return;
    const mine = (id: string) => id.startsWith(`${ns}~`);
    setProviderList((list) => list.filter((p) => p.id !== ns));
    setCatalogList((list) => list.filter((c) => !mine(c.id)));
    setSources((set) => new Set([...set].filter((id) => !mine(id))));
    setOrder((list) => list.filter((id) => !mine(id)));
    setCatalogs((set) => new Set([...set].filter((id) => !mine(id))));
  };

  const copy = () => {
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject(new Error('no clipboard'))).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => window.prompt(T.copyPrompt, url),
    );
  };

  // A provider with several sources is a group of its own (lampa-ua's sites); the providers
  // that are one source each share one group.
  // Each of the user's modules is a group of its own, after the built-in ones.
  const builtin = providerList.filter((p) => !p.module);
  const multi = builtin.filter((p) => p.sources.length > 1);
  const single = builtin.filter((p) => p.sources.length === 1);
  const providers = [
    ...multi.map((p) => ({ id: p.id, name: PROVIDER_TEXT[p.id]?.[lang] ?? p.name, sources: p.sources })),
    ...(single.length ? [{ id: 'other', name: multi.length ? PROVIDER_TEXT.other[lang] : '', sources: single.flatMap((p) => p.sources) }] : []),
    ...providerList.filter((p) => p.module && p.sources.length).map((p) => ({ id: p.id, name: p.name, sources: p.sources })),
  ];
  const qualityLabel = (q: string) => QUALITY_LABEL[q] ?? (q === '480p' ? T.q480 : T.qUnknown);
  const describeSource = (s: Source) => SOURCE_TEXT[s.id]?.[lang] ?? s.description;
  const everySource = providers.flatMap((p) => p.sources);
  const sourceById = new Map(everySource.map((s) => [s.id, s]));
  const groupOf = new Map(providers.flatMap((p) => p.sources.map((s) => [s.id, p.name] as const)));

  // Filter chips: the languages the sources declare (most used first) and the kinds they carry.
  const langOptions = useMemo(() => {
    const count = new Map<string, number>();
    for (const s of everySource) for (const l of s.languages ?? []) count.set(l, (count.get(l) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l]) => l);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerList]);
  const kindOptions = KINDS.filter((k) => everySource.some((s) => kindsOf(s).includes(k)));
  const needle = query.trim().toLocaleLowerCase();
  const filtering = Boolean(needle || langFilter.size || kindFilter.size || onlyOn);
  const shows = (s: Source) =>
    (!needle || [s.name, s.id, describeSource(s) ?? '', s.description ?? ''].some((t) => t.toLocaleLowerCase().includes(needle))) &&
    (!langFilter.size || (s.languages ?? []).some((l) => langFilter.has(l))) &&
    (!kindFilter.size || kindsOf(s).some((k) => kindFilter.has(k))) &&
    (!onlyOn || sources.has(s.id));
  const shownGroups = providers.map((p) => ({ ...p, shown: p.sources.filter(shows) })).filter((p) => p.shown.length);
  const shownIds = shownGroups.flatMap((p) => p.shown.map((s) => s.id));
  const setMany = (ids: string[], on: boolean) =>
    setSources((set) => {
      const next = new Set(set);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const toggleIn = <T,>(set: Set<T>, v: T) => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    return next;
  };

  // The priority list: the enabled sources in the user's order. Moving one keeps the switched-off
  // ones where they were in the full order.
  const ranked = order.filter((id) => sources.has(id) && sourceById.has(id));
  const moveTo = (id: string, index: number) =>
    setOrder((full) => {
      const on = full.filter((x) => sources.has(x) && sourceById.has(x));
      const from = on.indexOf(id);
      if (from < 0 || index === from || index < 0 || index >= on.length) return full;
      on.splice(from, 1);
      on.splice(index, 0, id);
      let k = 0;
      return full.map((x) => (sources.has(x) && sourceById.has(x) ? on[k++] : x));
    });
  const defaultOrder = providerList.flatMap((p) => p.sources.map((s) => s.id));
  const isDefaultOrder = !orderParam(order, defaultOrder, sources);
  const shownRanked = priorityAll || ranked.length <= PRIORITY_SHOWN + 2 ? ranked : ranked.slice(0, PRIORITY_SHOWN);
  // Dragging by the handle (mouse, pen or touch): the dragged source takes the place of the row
  // under the pointer. Listened to on the window: reordering moves the row in the DOM, which would
  // drop a pointer capture.
  const dragMove = (id: string, clientY: number) => {
    const to = shownRanked.findIndex((x) => {
      const r = priorityRows.current.get(x)?.getBoundingClientRect();
      return r && clientY >= r.top && clientY < r.bottom;
    });
    if (to >= 0 && shownRanked[to] !== id) moveTo(id, to);
  };
  dragMoveRef.current = dragMove;
  const startDrag = (id: string) => {
    setDragging(id);
    const move = (e: PointerEvent) => dragMoveRef.current(id, e.clientY);
    const end = () => {
      setDragging(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const chip = (active: boolean, label: React.ReactNode, onClick: () => void, key?: string) => (
    <GlassButton
      key={key}
      size="sm"
      aria-pressed={active}
      material={active ? 'tinted' : 'clear'}
      className={active ? 'bg-violet-600 text-white' : ''}
      onClick={onClick}
    >
      {label}
    </GlassButton>
  );

  return (
    <div className="backdrop min-h-dvh text-white">
      <main className="mx-auto flex max-w-2xl flex-col gap-3 px-4 pt-8 pb-40">
        <header className="mb-3 flex items-center gap-4">
          {state.logo ? (
            <img src={state.logo} alt="" className="size-14 flex-none rounded-2xl" />
          ) : (
            <div className="grid size-14 flex-none place-items-center rounded-2xl bg-gradient-to-br from-violet-500 to-sky-500 text-2xl font-extrabold">S</div>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold tracking-tight">{state.name}</h1>
            <p className="text-[13px] leading-snug text-neutral-300">{T.tagline}</p>
          </div>
          <GlassTabs
            aria-label={T.language}
            size="sm"
            value={lang}
            onValueChange={(v) => {
              if (!v) return;
              setLang(v as Lang);
              saveLang(v as Lang);
            }}
            options={LANGS.map((l) => ({ value: l, label: LANG_SHORT[l] }))}
          />
        </header>

        <Panel title={T.sourcesH} hint={T.sourcesHint}>
          {providers.length === 0 && <p className="text-[13px] text-neutral-400">{T.sourcesNone}</p>}
          {everySource.length > 0 && (
            <div className="mb-4 flex flex-col gap-3">
              <GlassInput
                className="w-full"
                type="search"
                autoComplete="off"
                spellCheck={false}
                aria-label={T.searchPh}
                placeholder={T.searchPh}
                clearLabel={T.clear}
                start={<HugeiconsIcon icon={Search01Icon} className="size-4 text-neutral-400" />}
                value={query}
                onValueChange={(v: string) => setQuery(v)}
              />
              {langOptions.length > 0 && (
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label={T.filterLang}>
                  <span className="w-full text-[12px] font-semibold tracking-wide text-neutral-400 uppercase sm:w-auto sm:pr-1">{T.filterLang}</span>
                  {langOptions.map((l) =>
                    chip(langFilter.has(l), <>{LANG_FLAG[l] && <span aria-hidden>{LANG_FLAG[l]}</span>}{langName(l, lang)}</>, () => setLangFilter((set) => toggleIn(set, l)), l),
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={T.filterKind}>
                {kindOptions.length > 0 && <span className="w-full text-[12px] font-semibold tracking-wide text-neutral-400 uppercase sm:w-auto sm:pr-1">{T.filterKind}</span>}
                {kindOptions.map((k) =>
                  chip(kindFilter.has(k), k === 'movie' ? T.kindMovie : k === 'series' ? T.kindSeries : T.kindAnime, () => setKindFilter((set) => toggleIn(set, k)), k),
                )}
                {chip(onlyOn, T.onlyOn, () => setOnlyOn((v) => !v), 'only-on')}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
                <span className="text-[13px] text-neutral-300" aria-live="polite">
                  {fill(T.countOn, { n: everySource.filter((x) => sources.has(x.id)).length, m: everySource.length })}
                  {filtering && (
                    <button type="button" className="ml-3 text-violet-300 underline-offset-2 hover:underline" onClick={() => {
                      setQuery('');
                      setLangFilter(new Set());
                      setKindFilter(new Set());
                      setOnlyOn(false);
                    }}>
                      {T.resetFilters}
                    </button>
                  )}
                </span>
                <div className="flex gap-2">
                  <GlassButton size="sm" disabled={!shownIds.some((id) => !sources.has(id))} onClick={() => setMany(shownIds, true)}>{T.shownOn}</GlassButton>
                  <GlassButton size="sm" disabled={!shownIds.some((id) => sources.has(id))} onClick={() => setMany(shownIds, false)}>{T.shownOff}</GlassButton>
                </div>
              </div>
            </div>
          )}
          {everySource.length > 0 && !shownGroups.length && <p className="text-[13px] text-neutral-400">{T.noMatch}</p>}
          <div className="flex flex-col gap-4">
            {shownGroups.map((p) => {
              const ids = p.shown.map((s) => s.id);
              const onCount = p.sources.filter((s) => sources.has(s.id)).length;
              const allOn = ids.every((id) => sources.has(id));
              const offByDefault = p.sources.every((s) => s.defaultOff);
              // Big groups and groups off by default start collapsed; any filter opens them.
              const open = filtering || (openGroups[p.id] ?? !(p.sources.length > OPEN_MAX || offByDefault));
              const titled = Boolean(p.name) || p.sources.length > 1;
              return (
                <div key={p.id}>
                  {titled && (
                    <div className="mb-1 flex min-h-10 items-center justify-between gap-3">
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl py-1 text-left disabled:cursor-default"
                        aria-expanded={open}
                        disabled={filtering}
                        title={open ? T.collapse : T.expand}
                        onClick={() => setOpenGroups((g) => ({ ...g, [p.id]: !open }))}
                      >
                        <HugeiconsIcon icon={ArrowRight01Icon} className={`size-4 flex-none text-neutral-400 transition-transform ${open ? 'rotate-90' : ''}`} />
                        <span className="truncate text-[12px] font-semibold tracking-wide text-neutral-300 uppercase">{p.name || T.sourcesH}</span>
                        <span className="flex-none rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-neutral-300 tabular-nums">
                          {onCount}/{p.sources.length}
                        </span>
                        {offByDefault && <span className="basis-full pl-6 text-[11px] text-neutral-400 sm:basis-auto sm:pl-0">{T.offByDefault}</span>}
                      </button>
                      <Switch label="" aria-label={T.groupSwitch} color={GREEN} checked={allOn} onChange={(on) => setMany(ids, on)} />
                    </div>
                  )}
                  {open &&
                    p.shown.map((s) => (
                      <Row
                        key={s.id}
                        title={
                          <>
                            {s.name}
                            {(s.languages ?? []).length > 0 && (
                              <span className="ml-2 text-[12px] font-normal text-neutral-400" title={(s.languages ?? []).map((l) => langName(l, lang)).join(', ')}>
                                {(s.languages ?? []).map((l) => LANG_FLAG[l] ?? l.toUpperCase()).join(' ')}
                              </span>
                            )}
                            {s.anime && <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-neutral-300">{T.animeTag}</span>}
                            {s.defaultOff && !offByDefault && <span className="ml-2 text-[11px] font-normal text-neutral-400">{T.offByDefault}</span>}
                          </>
                        }
                        detail={describeSource(s)}
                        control={<Switch label="" color={GREEN} checked={sources.has(s.id)} onChange={(on) => setSources((set) => flip(set, s.id, on))} />}
                      />
                    ))}
                </div>
              );
            })}
          </div>
          {none && <p className="mt-3 text-[13px] text-rose-400">{T.sourcesWarn}</p>}
        </Panel>

        {catalogList.length > 0 && (
          <Panel
            title={T.catalogsH}
            hint={T.catalogsHint}
            aside={
              catalogList.length > 3 && (
                <GlassButton
                  size="sm"
                  onClick={() => {
                    const allOn = catalogList.every((c) => catalogs.has(c.id));
                    setCatalogs(allOn ? new Set() : new Set(catalogList.map((c) => c.id)));
                  }}
                >
                  {catalogList.every((c) => catalogs.has(c.id)) ? T.none : T.all}
                </GlassButton>
              )
            }
          >
            {catalogList.map((c) => (
              <Row
                key={`${c.type}:${c.id}`}
                title={CATALOG_TEXT[c.id]?.[lang] ?? c.name}
                detail={`${c.type === 'movie' ? T.movies : T.series}${c.search ? ` · ${T.searchTag}` : ''}`}
                control={<Switch label="" checked={catalogs.has(c.id)} onChange={(on) => setCatalogs((set) => flip(set, c.id, on))} />}
              />
            ))}
          </Panel>
        )}

        <Panel title={T.modulesH} hint={T.modulesHint}>
          {modules.map((m) => {
            const p = providerList.find((x) => x.id === m.ns);
            return (
              <Row
                key={m.url}
                title={p?.name ?? m.url}
                detail={
                  <span className={m.error ? 'text-rose-400' : undefined}>
                    {m.error ? `${T.moduleDown}: ${m.error}` : p && !p.sources.length ? `${m.url} · ${T.moduleAlways}` : m.url}
                  </span>
                }
                control={
                  <GlassButton size="sm" className="w-8 !px-0" aria-label={T.remove} icon={<HugeiconsIcon icon={Delete02Icon} />} onClick={() => removeModule(m)} />
                }
              />
            );
          })}
          <form
            className="mt-2 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.url.trim() && !checking) void addModule();
            }}
          >
            <GlassInput
              className="w-full"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder={T.moduleUrl}
              value={draft.url}
              onValueChange={(v: string) => setDraft((d) => ({ ...d, url: v }))}
            />
            <div className="flex items-center gap-2">
              <GlassInput
                className="min-w-0 flex-1"
                type="password"
                autoComplete="off"
                placeholder={T.moduleKey}
                value={draft.key}
                onValueChange={(v: string) => setDraft((d) => ({ ...d, key: v }))}
              />
              <GlassButton type="submit" disabled={!draft.url.trim() || checking}>
                {checking ? T.checking : T.add}
              </GlassButton>
            </div>
            {moduleError && <p className="text-[13px] text-rose-400">{moduleError}</p>}
          </form>
        </Panel>

        <Panel title={T.qualityH} hint={T.qualityHint}>
          <div className="flex flex-wrap gap-x-6 gap-y-3 pt-1">
            {state.qualityGroups.map((q) => (
              <Checkbox key={q} label={qualityLabel(q)} checked={!hidden.has(q)} onChange={(on) => setHidden((set) => flip(set, q, !on))} />
            ))}
          </div>
        </Panel>

        <Panel
          title={T.sortH}
          hint={T.sortHint}
          aside={
            <GlassTabs
              aria-label={T.sortH}
              value={sort}
              onValueChange={(v) => v && setSort(v)}
              options={[
                { value: 'source', label: T.sortSource },
                { value: 'quality', label: T.sortQuality },
              ]}
            />
          }
        >
          {sort === 'quality' ? (
            <p className="text-[13px] text-neutral-400">{T.priorityQuality}</p>
          ) : (
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-[14px] font-medium text-neutral-100">{T.priorityH}</h3>
                  <p className="text-[12px] text-neutral-400">{T.priorityHint}</p>
                </div>
                <GlassButton size="sm" disabled={isDefaultOrder} onClick={() => setOrder(defaultOrder)}>
                  {T.resetOrder}
                </GlassButton>
              </div>
              {!ranked.length && <p className="text-[13px] text-neutral-400">{T.priorityEmpty}</p>}
              <ol className="flex flex-col">
                {shownRanked.map((id, i) => {
                  const s = sourceById.get(id)!;
                  return (
                    <li
                      key={id}
                      ref={(el) => {
                        if (el) priorityRows.current.set(id, el);
                        else priorityRows.current.delete(id);
                      }}
                      className={`flex min-h-11 items-center gap-2 border-t border-white/[0.07] py-1 first:border-t-0 ${dragging === id ? 'rounded-xl bg-white/10' : ''}`}
                    >
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label={T.dragHint}
                        title={T.dragHint}
                        className="grid size-8 flex-none cursor-grab touch-none place-items-center rounded-lg text-neutral-400 hover:text-white active:cursor-grabbing"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          startDrag(id);
                        }}
                      >
                        <HugeiconsIcon icon={DragDropVerticalIcon} className="size-4" />
                      </span>
                      <span className="w-6 flex-none text-right text-[12px] text-neutral-500 tabular-nums">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[14px] font-medium text-neutral-100">{s.name}</div>
                        {groupOf.get(id) && <div className="truncate text-[12px] text-neutral-400">{groupOf.get(id)}</div>}
                      </div>
                      <button
                        type="button"
                        aria-label={`${T.moveUp}: ${s.name}`}
                        title={T.moveUp}
                        disabled={i === 0}
                        className="grid size-9 flex-none place-items-center rounded-xl bg-white/[0.06] text-neutral-200 hover:bg-white/15 disabled:opacity-30"
                        onClick={() => moveTo(id, i - 1)}
                      >
                        <HugeiconsIcon icon={ArrowUp01Icon} className="size-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`${T.moveDown}: ${s.name}`}
                        title={T.moveDown}
                        disabled={i === ranked.length - 1}
                        className="grid size-9 flex-none place-items-center rounded-xl bg-white/[0.06] text-neutral-200 hover:bg-white/15 disabled:opacity-30"
                        onClick={() => moveTo(id, i + 1)}
                      >
                        <HugeiconsIcon icon={ArrowDown01Icon} className="size-4" />
                      </button>
                    </li>
                  );
                })}
              </ol>
              {ranked.length > PRIORITY_SHOWN + 2 && (
                <div className="mt-2">
                  <GlassButton size="sm" onClick={() => setPriorityAll((v) => !v)}>
                    {priorityAll ? T.showLess : fill(T.showAll, { n: ranked.length })}
                  </GlassButton>
                </div>
              )}
            </div>
          )}
        </Panel>

        <Panel title={T.linkH} hint={T.linkHint}>
          <code className="block rounded-2xl bg-black/40 px-3 py-2.5 font-mono text-[12px] break-all text-neutral-300">{saving ? T.saving : url}</code>
          {saveFailed && <p className="mt-2 text-[13px] text-rose-400">{T.saveFailed}</p>}
        </Panel>
      </main>

      <div className="fixed inset-x-0 bottom-0 z-10 px-4 pt-6 pb-[calc(16px+env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-2xl items-center gap-2">
          {/* Two installs side by side: Stremio and Nuvio take the same manifest link. */}
          {([
            ['Stremio', 'stremio', 'bg-violet-600'],
            ['Nuvio', 'nuvio', 'bg-sky-600'],
          ] as const).map(([app, scheme, color]) => (
            <GlassButton
              key={app}
              size="lg"
              material="tinted"
              className={`min-w-0 flex-1 ${color} text-white`}
              disabled={none || saving}
              onClick={() => {
                window.location.href = `${scheme}://${url.replace(/^https?:\/\//, '')}`;
              }}
            >
              <span className="hidden sm:inline">{T.installIn} </span>
              {app}
            </GlassButton>
          ))}
          <GlassButtonGroup size="lg" aria-label={T.actions} disabled={saving}>
            <GlassButtonGroupItem reveal={copied ? T.copied : T.copy} onClick={copy}>
              <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              reveal={T.web}
              onClick={() => window.open(`https://web.stremio.com/#/addons?addon=${encodeURIComponent(url)}`, '_blank', 'noopener')}
            >
              <HugeiconsIcon icon={Globe02Icon} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
        </div>
      </div>
    </div>
  );
}
