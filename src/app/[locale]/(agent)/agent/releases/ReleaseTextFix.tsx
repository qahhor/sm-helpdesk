'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { LOCALES, type Locale } from '@/i18n/locales';
import { RELEASE_FIX_REASON_MAX, RELEASE_FIX_REASON_MIN, releaseTextChanges, type ReleaseTexts } from '@/modules/hdk/api/constants';
import { cn } from '@/ui/cn';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { FormError, revealError } from '@/ui/components/FormError';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { SectionTitle } from '@/ui/components/typography';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { correctReleaseAction } from './actions/correct';

// Исправление текста опубликованного релиза (план HDK3, Г2; решение 0670). Показаны только поля, где текст уже есть:
// перевод и пункт у опубликованного релиза не добавляют. Прежний текст уходит вместе с новым, поэтому чужая правка не
// затирается. Права, причину и журнал проверяет сервер.

export type FixLabels = Record<'title' | 'hint' | 'open' | 'cancel' | 'save' | 'saving' | 'reason' | 'reasonHint' | 'language' | 'heading' | 'intro' | 'item' | 'nothing' | 'conflict' | 'invalid_input' | 'failed', string>;

export function ReleaseTextFix({ releaseId, texts, locale, done, labels: t }: { releaseId: string; texts: ReleaseTexts; locale: Locale; /** Адрес этой страницы с отметкой итога. */ done: string; labels: FixLabels }) {
  const router = useRouter();
  const filled = LOCALES.filter((code) => texts.translations[code].title || texts.translations[code].intro || texts.items.some((item) => item.texts[code]));
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState<Locale>(filled.includes(locale) ? locale : (filled[0] ?? locale));
  const [draft, setDraft] = useState(texts);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const notice = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const returnFocus = useRef(false);
  const changes = releaseTextChanges(texts, draft);
  useUnsavedGuard(open && (changes.length > 0 || reason !== ''));
  useEffect(() => {
    if (open) first.current?.focus();
    else if (returnFocus.current) opener.current?.focus();
    returnFocus.current = open;
  }, [open]);
  useEffect(() => {
    if (error) revealError(notice.current);
  }, [error]);

  const head = (field: 'title' | 'intro', value: string) => setDraft({ ...draft, translations: { ...draft.translations, [lang]: { ...draft.translations[lang], [field]: value } } });
  const item = (index: number, value: string) => setDraft({ ...draft, items: draft.items.map((row, i) => (i === index ? { ...row, texts: { ...row.texts, [lang]: value } } : row)) });
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (changes.length === 0) { setError(t.nothing); return; }
    setBusy(true);
    try {
      const result = await correctReleaseAction({ releaseId, reason, changes });
      if (result === 'success') {
        setOpen(false);
        setDraft(texts);
        setReason('');
        router.replace(done, { scroll: false });
      } else setError(t[result]);
    } catch {
      setError(t.failed);
    } finally {
      setBusy(false);
    }
  }
  const was = texts.translations[lang];
  return (
    <Card className="flex min-w-0 flex-col gap-3 p-4" data-testid="release-fix">
      <SectionTitle size="sub">{t.title}</SectionTitle>
      <p className="text-sm text-secondary-foreground">{t.hint}</p>
      {!open && <Button ref={opener} type="button" variant="secondary" className="self-start" onClick={() => setOpen(true)}>{t.open}</Button>}
      {open && (
        <form onSubmit={save} aria-label={t.title} className="flex min-w-0 flex-col gap-3">
          {error && <FormError ref={notice}>{error}</FormError>}
          <div className="flex flex-col gap-1">
            <Label htmlFor="release-fix-reason">{t.reason}</Label>
            <Input ref={first} id="release-fix-reason" value={reason} onChange={(event) => setReason(event.target.value)} required minLength={RELEASE_FIX_REASON_MIN} maxLength={RELEASE_FIX_REASON_MAX} autoComplete="off" aria-describedby="release-fix-reason-hint" />
            <p id="release-fix-reason-hint" className="text-sm text-muted-foreground">{t.reasonHint}</p>
          </div>
          {filled.length > 1 && (
            <div role="group" aria-label={t.language} className="flex gap-1">
              {filled.map((code) => (
                <Button key={code} type="button" variant="ghost" size="small" aria-pressed={code === lang} className={cn(code === lang && 'bg-selected text-selected-foreground hover:bg-selected')} onClick={() => setLang(code)}>
                  {code.toUpperCase()}
                </Button>
              ))}
            </div>
          )}
          {was.title && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="release-fix-title">{t.heading}</Label>
              <Input id="release-fix-title" value={draft.translations[lang].title} onChange={(event) => head('title', event.target.value)} required maxLength={200} lang={lang} autoComplete="off" />
            </div>
          )}
          {was.intro && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="release-fix-intro">{t.intro}</Label>
              <Textarea id="release-fix-intro" value={draft.translations[lang].intro} onChange={(event) => head('intro', event.target.value)} rows={3} maxLength={4000} lang={lang} />
            </div>
          )}
          {texts.items.map((row, index) => row.texts[lang] && (
            <div key={index} className="flex flex-col gap-1">
              <Label htmlFor={`release-fix-item-${index}`}>{`${t.item} ${index + 1}`}</Label>
              <Textarea id={`release-fix-item-${index}`} value={draft.items[index]!.texts[lang]} onChange={(event) => item(index, event.target.value)} required rows={2} maxLength={4000} lang={lang} />
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {/* submit-plain: повтор закрывает busy, прежний текст в запросе не даёт записать правку дважды */}
            <Button type="submit" disabled={busy}>{busy ? t.saving : t.save}</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => { setDraft(texts); setReason(''); setError(''); setOpen(false); }}>{t.cancel}</Button>
          </div>
        </form>
      )}
    </Card>
  );
}
