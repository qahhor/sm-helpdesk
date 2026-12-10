'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { ReleaseDraftInput, ReleaseItemInput } from '@/modules/hdk/api/release-input';
import type { ModuleOption } from '@/modules/hdr/api';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { saveReleaseAction } from './actions';
import { ReleaseSuggestions, type ReleaseSources } from './ReleaseSuggestions';

export type ReleaseEditorLabels = typeof import('../../../../../../messages/ru.json').ReleaseEditor;
const fieldClass = 'flex min-w-0 flex-col gap-1 text-sm font-medium';
const emptyItem = (): ReleaseItemInput => ({ kind: 'new', moduleId: null, articleNumber: null, ideaNumber: null, problemNumber: null, texts: { ru: '', uz: '', en: '' } });

export function ReleaseForm({ initial, locale, modules, labels: t, readOnly, sources, children }: {
  initial: ReleaseDraftInput;
  locale: Locale;
  modules: ModuleOption[];
  labels: ReleaseEditorLabels;
  readOnly: boolean;
  sources: ReleaseSources | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(initial);
  const [lang, setLang] = useState(locale);
  const [ids, setIds] = useState(() => initial.items.map((_, i) => i));
  const nextId = useRef(ids.length);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [savedRevision, setSavedRevision] = useState(initial.revision);

  function change(fields: Partial<ReleaseDraftInput>) {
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
    if (busy || readOnly) return;
    setBusy(true);
    try {
      const result = await saveReleaseAction(draft);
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
      if (initial.releaseId) router.refresh();
      else router.replace(`/${locale}/agent/releases?edit=${result.releaseId}&saved=1`, { scroll: false });
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  }
  const translated = draft.translations[lang];
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={t.language} className="flex flex-wrap gap-2">
        {LOCALES.map((code) => <Button key={code} type="button" variant={code === lang ? 'primary' : 'secondary'} size="small" aria-pressed={code === lang} onClick={() => setLang(code)}>{code.toUpperCase()}</Button>)}
      </div>
      <form onSubmit={save} aria-label={t.editor}>
        <fieldset disabled={busy || readOnly} className="flex min-w-0 flex-col gap-4">
          <div className="grid gap-3 tablet:grid-cols-3">
            <label className={fieldClass}>{t.version}<Input required maxLength={12} value={draft.version} onChange={(e) => change({ version: e.target.value })} /></label>
            <label className={fieldClass}>{t.date}<Input type="date" required value={draft.releasedAt} onChange={(e) => change({ releasedAt: e.target.value })} /></label>
            <label className={fieldClass}>{t.audience}<Select value={draft.audience} onChange={(e) => change({ audience: e.target.value as ReleaseDraftInput['audience'] })}>
              {(['internal','clients','public'] as const).map((a) => <option key={a} value={a}>{t.audiences[a]}</option>)}
            </Select></label>
          </div>
          <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-1 text-sm font-medium">{t.modules}</legend>
            {modules.map((module) => <label className="flex items-center gap-2 text-sm" key={module.moduleId}>
              <input type="checkbox" checked={draft.moduleIds.includes(module.moduleId)} onChange={(e) => change({ moduleIds: e.target.checked ? [...draft.moduleIds, module.moduleId] : draft.moduleIds.filter((id) => id !== module.moduleId) })} />
              {module.name}
            </label>)}
          </fieldset>
          {draft.audience === 'internal' && draft.items.some((i) => i.ideaNumber !== null) && <Alert tone="info">{t.internalIdea}</Alert>}
          <label className={fieldClass}>{t.title} ({lang.toUpperCase()})<Input maxLength={200} value={translated.title} onChange={(e) => change({ translations: { ...draft.translations, [lang]: { ...translated, title: e.target.value } } })} /></label>
          <label className={fieldClass}>{t.intro} ({lang.toUpperCase()})<Textarea maxLength={4000} value={translated.intro} onChange={(e) => change({ translations: { ...draft.translations, [lang]: { ...translated, intro: e.target.value } } })} /></label>
          {draft.items.map((item, index) => (
            <fieldset key={ids[index]} className="grid min-w-0 gap-3 rounded-control border border-border p-3">
              <legend className="px-1 font-medium">{t.item} {index + 1}</legend>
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
              <div className="grid gap-3 tablet:grid-cols-3">
                {(['articleNumber','ideaNumber','problemNumber'] as const).map((key) => <label key={key} className={fieldClass}>{t[key]}
                  <Input type="number" min={1} step={1} value={item[key] ?? ''} onChange={(e) => editItem(index, { [key]: e.target.value ? Number(e.target.value) : null })} />
                </label>)}
              </div>
              {!readOnly && <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" size="small" disabled={!index} onClick={() => move(index,index-1)}>{t.up}</Button>
                <Button type="button" variant="secondary" size="small" disabled={index === draft.items.length-1} onClick={() => move(index,index+1)}>{t.down}</Button>
                <Button type="button" variant="secondary" size="small" onClick={() => { setIds(ids.filter((_, i) => i !== index)); change({ items: draft.items.filter((_, i) => i !== index) }); }}>{t.remove}</Button>
              </div>}
            </fieldset>
          ))}
          {!readOnly && sources && <ReleaseSuggestions locale={lang} labels={t.ai} sources={sources} onItems={(items) => {
            if (draft.items.length + items.length > 100) { setError(t.ai.limit); return; }
            setIds([...ids, ...items.map(() => nextId.current++)]);
            change({ items: [...draft.items, ...items] });
          }} />}
          {!readOnly && <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={draft.items.length >= 100} onClick={() => { setIds([...ids, nextId.current++]); change({ items: [...draft.items, emptyItem()] }); }}>{t.add}</Button>
            {/* submit-plain: форма с обработчиком onSubmit без действия сервера, повторную отправку держит её состояние */}
            <Button type="submit">{t.save}</Button>
          </div>}
        </fieldset>
      </form>
      {error && <Alert tone="danger">{error}</Alert>}
      {dirty && initial.releaseId && <p className="text-sm text-secondary-foreground">{t.unsaved}</p>}
      {!dirty && !busy && savedRevision === initial.revision && children}
    </div>
  );
}
