import { useEffect, useMemo, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Copy01Icon, Globe02Icon, Tick02Icon } from '@hugeicons/core-free-icons';

import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassTabs } from '@/components/liquid-glass';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
import { CATALOG_TEXT, PROVIDER_TEXT, LANGS, LANG_SHORT, SOURCE_TEXT, TEXT, pickLang, saveLang, type Lang } from './i18n';

export interface PageState {
  name: string;
  version: string;
  logo?: string;
  providers: Array<{ id: string; name: string; sources: Array<{ id: string; name: string; description?: string; anime?: boolean }> }>;
  catalogs: Array<{ id: string; type: string; name: string; search?: boolean }>;
  config: { sources?: string[]; catalogs?: string[]; qualityFilter: string[]; sort: 'source' | 'quality'; realdebrid?: string };
  qualityGroups: string[];
}

const QUALITY_LABEL: Record<string, string> = { '2160p': '4K', '1080p': '1080p', '720p': '720p' };
const GREEN = '#34c759';

/** The manifest config segment, defaults left out (same rules as src/config.ts serializeConfig). */
function configSegment(state: PageState, sources: Set<string>, catalogs: Set<string>, hidden: Set<string>, sort: string) {
  const allSources = state.providers.flatMap((p) => p.sources.map((s) => s.id));
  const parts: string[] = [];
  if (sources.size !== allSources.length) parts.push(`sources=${allSources.filter((id) => sources.has(id)).join(',')}`);
  // Ids, not rows: "streamhub-any" is both the Movies and the Series search.
  const catalogIds = [...new Set(state.catalogs.map((c) => c.id))];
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
  const allSources = useMemo(() => state.providers.flatMap((p) => p.sources.map((s) => s.id)), [state]);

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

  const segment = configSegment(state, sources, catalogs, hidden, sort);
  const url = `${location.origin}${segment ? `/${encodeURIComponent(segment)}` : ''}/manifest.json`;
  const none = sources.size === 0;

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
  const multi = state.providers.filter((p) => p.sources.length > 1);
  const single = state.providers.filter((p) => p.sources.length === 1);
  const providers = [
    ...multi.map((p) => ({ id: p.id, name: PROVIDER_TEXT[p.id]?.[lang] ?? p.name, sources: p.sources })),
    ...(single.length ? [{ id: 'other', name: multi.length ? PROVIDER_TEXT.other[lang] : '', sources: single.flatMap((p) => p.sources) }] : []),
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
                  {p.name && (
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

        {state.catalogs.length > 0 && (
          <Panel title={T.catalogsH} hint={T.catalogsHint}>
            {state.catalogs.map((c) => (
              <Row
                key={`${c.type}:${c.id}`}
                title={CATALOG_TEXT[c.id]?.[lang] ?? c.name}
                detail={`${c.type === 'movie' ? T.movies : T.series}${c.search ? ` · ${T.searchTag}` : ''}`}
                control={<Switch label="" checked={catalogs.has(c.id)} onChange={(on) => setCatalogs((set) => flip(set, c.id, on))} />}
              />
            ))}
          </Panel>
        )}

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
          <code className="block rounded-2xl bg-black/40 px-3 py-2.5 font-mono text-[12px] break-all text-neutral-300">{url}</code>
        </Panel>
      </main>

      <div className="fixed inset-x-0 bottom-0 z-10 px-4 pt-6 pb-[calc(16px+env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-2xl items-center gap-2">
          <GlassButton
            size="lg"
            material="tinted"
            className="flex-1 bg-violet-600 text-white"
            disabled={none}
            onClick={() => {
              window.location.href = `stremio://${url.replace(/^https?:\/\//, '')}`;
            }}
          >
            {T.install}
          </GlassButton>
          <GlassButtonGroup size="lg" aria-label={T.actions}>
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
