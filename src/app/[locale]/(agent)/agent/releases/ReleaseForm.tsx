'use client';

import { ArrowDown, ArrowUp, Check, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { LOCALES, type Locale } from '@/i18n/locales';
import { PRODUCT_VERSION_PATTERN, RELEASE_SUBJECT_MARK } from '@/modules/hdk/api/constants';
import type { ReleaseWork } from '@/modules/hdk/api/release-work';
import type { ReleaseDraftInput, ReleaseItemInput } from '@/modules/hdk/api/release-input';
import type { ModuleOption } from '@/modules/hdr/api';
import { cn } from '@/ui/cn';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { Card } from '@/ui/components/card';
import { SectionTitle } from '@/ui/components/typography';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { releaseHref, type Desk } from './desk';
import { ReleaseWorkPanel, type WorkLabels } from './ReleaseWorkPanel';
import { saveReleaseAction } from './actions';
import { ReleaseSuggestions, type ReleaseSources } from './ReleaseSuggestions';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';

export type ReleaseEditorLabels = typeof import('../../../../../../messages/ru.json').ReleaseEditor;
const fieldClass = 'flex min-w-0 flex-col gap-1 text-sm font-medium';
const emptyItem = (): ReleaseItemInput => ({ kind: 'new', moduleId: null, articleNumber: null, ideaNumber: null, problemNumber: null, texts: { ru: '', uz: '', en: '' } });

export function ReleaseForm({ initial, desk, saved, work, workLabels, locale, modules, labels: t, readOnly, sources, children }: {
  initial: ReleaseDraftInput;
  desk: Desk;
  saved: boolean;
  work: ReleaseWork;
  workLabels: WorkLabels;
  locale: Locale;
  modules: ModuleOption[];
  labels: ReleaseEditorLabels;
  readOnly: boolean;
  sources: ReleaseSources | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const [selected,setSelected] = useState(work);
  const [removing,setRemoving] = useState<number | null>(null);
  const [draft, setDraft] = useState(initial);
  const [lang, setLang] = useState(locale);
  const [ids, setIds] = useState(() => initial.items.map((_, i) => i));
  const nextId = useRef(ids.length);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [savedRevision, setSavedRevision] = useState(initial.revision);

  useUnsavedGuard(dirty);
  const l = t.desk;
  const locked = readOnly || busy || savedRevision !== initial.revision;
  const titleCount = LOCALES.filter(code => draft.translations[code].title.trim()).length;
  const missing = draft.items.filter(item => !LOCALES.some(code => item.texts[code].trim())).length;
  const markers = draft.items.some(item => LOCALES.some(code => item.texts[code].includes(RELEASE_SUBJECT_MARK)));
  const internalIdea = draft.audience === 'internal' && draft.items.some(item => item.ideaNumber !== null);
  const versionValid = PRODUCT_VERSION_PATTERN.test(draft.version.trim());

  function change(fields: Partial<ReleaseDraftInput>) {
    setRemoving(null);
    setDirty(true);
    setError('');
    setDraft({ ...draft, ...fields });
  }
  function editItem(index: number, fields: Partial<ReleaseItemInput>) {
    change({ items: draft.items.map((item, i) => i === index ? { ...item, ...fields } : item) });
  }
  function move(index: number, to: number) {
    const items = draft.items.slice();
    const keys = ids.slice();
    items.splice(to, 0, items.splice(index, 1)[0]);
    keys.splice(to, 0, keys.splice(index, 1)[0]);
    setIds(keys);
    change({ items });
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    if (!versionValid) { setError(l.versionHint); return; }
    setBusy(true);
    try {
      const result = await saveReleaseAction({ ...draft, links: { tasks: selected.tasks.map(task=>task.id), tickets: selected.tickets.map(ticket=>ticket.id) } });
      if (!result.ok) {
        const errors: Partial<Record<typeof result.reason, string>> = {
          conflict: t.conflict, invalid_input: t.invalid,
          idea_not_in_development: t.ideaStatus, release_audience_conflict: t.internalIdea,
          release_hidden_link: t.hiddenLink,
        };
        setError(errors[result.reason] ?? t.failed);
        return;
      }
      setDirty(false);
      setSavedRevision(result.revision);
      setDraft({ ...draft, releaseId: result.releaseId, revision: result.revision });
      if (initial.releaseId && saved) router.refresh();
      else router.replace('/' + locale + releaseHref(desk,{edit:result.releaseId,saved:'1'}), { scroll:false });
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  }
  const translated = draft.translations[lang];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <form onSubmit={save} aria-label={t.editor} className="flex min-w-0 flex-col gap-3" data-release-editor="">
        <fieldset disabled={busy || savedRevision !== initial.revision} className="grid min-w-0 grid-cols-1 items-start gap-4 laptop:grid-cols-3">
          <div className="flex min-w-0 flex-col gap-4 laptop:col-span-2">
            <Card className="flex min-w-0 flex-col gap-3 p-4">
              <SectionTitle size="sub">{l.settings}</SectionTitle>
          <fieldset disabled={readOnly} className="grid min-w-0 gap-3 tablet:grid-cols-3">
            <label className={fieldClass}>{t.version}<Input required maxLength={12} placeholder="5.15.0" aria-invalid={!!draft.version && !versionValid} aria-describedby="version-format" value={draft.version} onChange={(e) => change({ version: e.target.value })} /></label>
            <label className={fieldClass}>{t.date}<Input type="date" required className="min-w-0 max-w-full" value={draft.releasedAt} onChange={(e) => change({ releasedAt: e.target.value })} /></label>
            <label className={fieldClass}>{t.audience}<Select value={draft.audience} onChange={(e) => change({ audience: e.target.value as ReleaseDraftInput['audience'] })}>
              {(['internal','clients','public'] as const).map((a) => <option key={a} value={a}>{t.audiences[a]}</option>)}
            </Select></label>
          </fieldset>
          <p id="version-format" className={cn('text-xs', draft.version && !versionValid ? 'text-destructive-on-bg' : 'text-secondary-foreground')}>{l.versionHint}</p>
          <p className="rounded-control bg-card-soft px-3 py-2 text-sm text-secondary-foreground">{l.visibility[draft.audience]}</p>
          {modules.length>0 && <fieldset disabled={readOnly} className="flex min-w-0 flex-wrap gap-2">
            <legend className="mb-1 text-sm font-medium">{t.modules}</legend>
            {modules.map((module) => <label className="flex min-h-control max-w-full cursor-pointer items-center gap-2 rounded-control border border-border px-3 text-sm wrap-anywhere has-checked:border-transparent has-checked:bg-selected has-checked:text-selected-foreground" key={module.moduleId}>
              <input className="size-4 shrink-0 accent-primary" type="checkbox" disabled={draft.items.some(item=>item.moduleId===module.moduleId)} checked={draft.moduleIds.includes(module.moduleId) || draft.items.some(item=>item.moduleId===module.moduleId)} onChange={(e) => change({ moduleIds: e.target.checked ? [...draft.moduleIds, module.moduleId] : draft.moduleIds.filter((id) => id !== module.moduleId) })} />
              {module.name}
            </label>)}
          </fieldset>}
          {internalIdea && <Alert tone="info">{t.internalIdea}</Alert>}
            </Card>
            <Card className="flex min-w-0 flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionTitle size="sub">{l.copy}</SectionTitle>
                <div role="group" aria-label={t.language} className="flex gap-1 rounded-control bg-card-soft p-1">
                  {LOCALES.map(code => {
                    const filled = draft.translations[code].title.trim() && draft.items.length > 0 && draft.items.every(item => item.texts[code].trim() && !item.texts[code].includes(RELEASE_SUBJECT_MARK));
                    return <Button key={code} variant="ghost" size="small" type="button" aria-pressed={code===lang}
                      className={cn('gap-1 px-2',code===lang && 'bg-selected text-selected-foreground hover:bg-selected')}
                      title={filled ? l.filled : l.partial} onClick={()=>setLang(code)}>
                      {code.toUpperCase()}{filled && <Check aria-hidden className="size-3.5 text-label-green-fg" />}
                    </Button>;
                  })}
                </div>
              </div>
          <label className={fieldClass}>{t.title} ({lang.toUpperCase()})<Input readOnly={readOnly} maxLength={200} value={translated.title} onChange={(e) => change({ translations: { ...draft.translations, [lang]: { ...translated, title: e.target.value } } })} /></label>
          <label className={fieldClass}>{t.intro} ({lang.toUpperCase()})<Textarea readOnly={readOnly} rows={3} maxLength={4000} value={translated.intro} onChange={(e) => change({ translations: { ...draft.translations, [lang]: { ...translated, intro: e.target.value } } })} /></label>
            </Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SectionTitle size="sub">{l.changes} ({draft.items.length})</SectionTitle>
              {!readOnly && <span className="text-xs text-secondary-foreground">{l.languageHint}</span>}
            </div>
            {!draft.items.length && !readOnly && <p className="text-sm text-secondary-foreground">{l.addHint}</p>}
          {draft.items.map((item, index) => (
            <Card asChild key={ids[index]}><fieldset disabled={readOnly} className="grid min-w-0 gap-3 p-4">
              <legend className="flex items-center gap-2 rounded-control bg-card px-2 font-medium">{t.item} {index + 1}
                <StatusLabel tone={item.kind === 'new' ? 'blue' : item.kind === 'fixed' ? 'teal' : 'purple'}>{t.kinds[item.kind]}</StatusLabel>
              </legend>
              <div className="grid gap-3 tablet:grid-cols-2">
                <label className={fieldClass}>{t.kind}<Select value={item.kind} onChange={(e) => editItem(index, { kind: e.target.value as ReleaseItemInput['kind'] })}>
                  {(['new','improved','fixed'] as const).map((k) => <option key={k} value={k}>{t.kinds[k]}</option>)}
                </Select></label>
                <label className={fieldClass}>{t.module}<Select value={item.moduleId ?? ''} onChange={(e) => editItem(index, { moduleId: e.target.value || null })}>
                  <option value="">{t.noModule}</option>
                  {modules.map((m) => <option key={m.moduleId} value={m.moduleId}>{m.name}</option>)}
                </Select></label>
              </div>
              <label className={fieldClass}>{t.text} ({lang.toUpperCase()})<Textarea maxLength={4000} value={item.texts[lang]} onChange={(e) => editItem(index, { texts: { ...item.texts, [lang]: e.target.value } })} /></label>
              <details open={Boolean(item.articleNumber || item.ideaNumber || item.problemNumber)} className="rounded-control bg-card-soft p-3">
                <DisclosureSummary className="text-sm font-medium text-link">{l.references}</DisclosureSummary>
              <div className="mt-3 grid gap-3 tablet:grid-cols-3">
                {(['articleNumber','ideaNumber','problemNumber'] as const).map((key) => <label key={key} className={fieldClass}>{t[key]}
                  <Input type="number" min={1} step={1} value={item[key] ?? ''} onChange={(e) => editItem(index, { [key]: e.target.value ? Number(e.target.value) : null })} />
                </label>)}
              </div>
              </details>
              {!readOnly && <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="secondary" size="small" disabled={!index} onClick={() => move(index,index-1)}><ArrowUp aria-hidden className="size-4" />{t.up}</Button>
                <Button type="button" variant="secondary" size="small" disabled={index === draft.items.length-1} onClick={() => move(index,index+1)}><ArrowDown aria-hidden className="size-4" />{t.down}</Button>
                {removing === ids[index] ? <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm">{l.removeHint}</span>
                  <Button size="small" type="button" variant="secondary" onClick={()=>setRemoving(null)}>{l.cancel}</Button>
                  <Button size="small" type="button" variant="secondary" className="text-destructive-on-bg" onClick={() => {
                    setIds(ids.filter((_, i) => i !== index)); change({ items: draft.items.filter((_, i) => i !== index) });
                  }}>{l.confirm}</Button>
                </div> : <Button type="button" size="small" variant="ghost" className="ms-auto text-destructive-on-bg" onClick={()=>setRemoving(ids[index]!)}>
                  <Trash2 aria-hidden className="size-4" />{t.remove}
                </Button>}
              </div>}
            </fieldset></Card>
          ))}
          {!readOnly && sources && <ReleaseSuggestions locale={lang} labels={t.ai} sources={sources} onItems={(items) => {
            if (draft.items.length + items.length > 100) { setError(t.ai.limit); return; }
            setIds([...ids, ...items.map(() => nextId.current++)]);
            change({ items: [...draft.items, ...items] });
          }} />}
          {!readOnly && <Button type="button" variant="secondary" className="self-start" disabled={draft.items.length >= 100} onClick={() => {
            setIds([...ids, nextId.current++]); change({ items: [...draft.items, emptyItem()] });
          }}><Plus aria-hidden className="size-4" />{t.add}</Button>}
          </div>
          <aside className="flex min-w-0 flex-col gap-4">
            <ReleaseWorkPanel value={selected} key={draft.version} version={draft.version} status={workLabels} labels={l}
              readOnly={readOnly} onChange={next => { setSelected(next); change({}); }} />
            {!readOnly && <Card className="flex flex-col gap-3 p-4">
              <SectionTitle size="sub">{l.review}</SectionTitle>
              <ul className="space-y-2 text-sm">
                {[[l.hasTitle,titleCount > 0],[l.hasItems,draft.items.length>0 && !missing],[l.noMarkers,!markers]].map(([label,ok])=>
                  <li key={String(label)} className="flex items-start gap-2">
                    <span className={cn('mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-chip border',ok ? 'text-label-green-fg' : 'text-label-orange-fg')}>
                      {ok && <Check aria-hidden className="size-3" />}<span className="sr-only">{ok ? l.filled : l.partial}</span>
                    </span>{label}
                  </li>)}
              </ul>
            </Card>}
          </aside>
        </fieldset>
        {!readOnly && <Card className="sticky bottom-0 z-sticky flex flex-wrap items-center justify-between gap-2 p-3 max-tablet:p-2">
          <div aria-live="polite" className="min-w-0 text-sm text-secondary-foreground">
            {error ? <Alert tone="danger">{error}</Alert> : busy ? l.saving : dirty ? t.unsaved : initial.releaseId ? t.saved : l.saveHint}
          </div>
          {/* submit-plain: onSubmit сохраняет снимок и блокирует повтор на время сохранения */}
          <Button type="submit" className="max-tablet:w-full" disabled={locked || (!dirty && !!initial.releaseId)}>{t.save}</Button>
        </Card>}
      </form>
      {!dirty && !busy && savedRevision === initial.revision && children}
    </div>
  );
}
