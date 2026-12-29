import { useEffect, useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Copy01Icon, Delete02Icon, Globe02Icon, PlayCircleIcon, Tick02Icon } from '@hugeicons/core-free-icons';

import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassTabs } from '@/components/liquid-glass';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { CATALOG_TEXT, PROVIDER_TEXT, LANGS, LANG_SHORT, SOURCE_TEXT, TEXT, pickLang, saveLang, type Lang } from './i18n';

type Provider = PageState['providers'][number];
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
  providers: Array<{ id: string; name: string; module?: boolean; sources: Array<{ id: string; name: string; description?: string; anime?: boolean }> }>;
  catalogs: Array<{ id: string; type: string; name: string; search?: boolean }>;
  config: { sources?: string[]; catalogs?: string[]; qualityFilter: string[]; sort: 'source' | 'quality'; realdebrid?: string; stored?: string };
  qualityGroups: string[];
}

const QUALITY_LABEL: Record<string, string> = { '2160p': '4K', '1080p': '1080p', '720p': '720p' };
const GREEN = '#34c759';

/** The manifest config segment, defaults left out (same rules as src/config.ts serializeConfig). */
function configSegment(state: PageState, providerList: Provider[], catalogList: Catalog[], sources: Set<string>, catalogs: Set<string>, hidden: Set<string>, sort: string) {
  const allSources = providerList.flatMap((p) => p.sources.map((s) => s.id));
  const parts: string[] = [];
  if (sources.size !== allSources.length) parts.push(`sources=${allSources.filter((id) => sources.has(id)).join(',')}`);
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

  const [sources, setSources] = useState(() => new Set(cfg.sources ? allSources.filter((id) => cfg.sources!.includes(id)) : allSources));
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

  const segment = configSegment(state, providerList, catalogList, sources, catalogs, hidden, sort);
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
      setSources((set) => new Set([...set, ...added.flatMap((p) => p.sources.map((x) => x.id))]));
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
          <div className="flex flex-col gap-5">
            {providers.map((p) => {
              const ids = p.sources.map((s) => s.id);
              const allOn = ids.every((id) => sources.has(id));
              return (
                <div key={p.id}>
                  {(p.name || ids.length > 1) && (
                    <div className="mb-1 flex min-h-8 items-center justify-between gap-3">
                      <span className="text-[12px] font-semibold tracking-wide text-neutral-400 uppercase">{p.name}</span>
                      {ids.length > 1 && (
                        <GlassButton
                          size="sm"
                          onClick={() =>
                            setSources((set) => {
                              const next = new Set(set);
                              for (const id of ids) {
                                if (allOn) next.delete(id);
                                else next.add(id);
                              }
                              return next;
                            })
                          }
                        >
                          {allOn ? T.none : T.all}
                        </GlassButton>
                      )}
                    </div>
                  )}
                  {p.sources.map((s) => (
                    <Row
                      key={s.id}
                      title={
                        <>
                          {s.name}
                          {s.anime && <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-neutral-300">{T.animeTag}</span>}
                        </>
                      }
                      detail={SOURCE_TEXT[s.id]?.[lang] ?? s.description}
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
          <Panel title={T.catalogsH} hint={T.catalogsHint}>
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
        />

        <Panel title={T.linkH} hint={T.linkHint}>
          <code className="block rounded-2xl bg-black/40 px-3 py-2.5 font-mono text-[12px] break-all text-neutral-300">{saving ? T.saving : url}</code>
          {saveFailed && <p className="mt-2 text-[13px] text-rose-400">{T.saveFailed}</p>}
        </Panel>
      </main>

      <div className="fixed inset-x-0 bottom-0 z-10 px-4 pt-6 pb-[calc(16px+env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-2xl items-center gap-2">
          <GlassButton
            size="lg"
            material="tinted"
            className="flex-1 bg-violet-600 text-white"
            disabled={none || saving}
            onClick={() => {
              window.location.href = `stremio://${url.replace(/^https?:\/\//, '')}`;
            }}
          >
            {T.install}
          </GlassButton>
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
            <GlassButtonGroupItem
              reveal="Nuvio"
              onClick={() => {
                window.location.href = `nuvio://${url.replace(/^https?:\/\//, '')}`;
              }}
            >
              <HugeiconsIcon icon={PlayCircleIcon} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
        </div>
      </div>
    </div>
  );
}
