'use client';

import { useEffect, useId, useState, useTransition } from 'react';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { replyTranslationResultAction, translateReplyAction } from './actions';
import { Checkbox } from '@/ui/components/checkbox';

// Перевод ответа на язык клиента в поле ответа (веха CMP1-1, часть В; решение 0350, поправка 14.3 ТЗ). Кнопка
// переводит текст сотрудника моделью и показывает перевод рядом с оригиналом; сотрудник правит перевод и отмечает
// "Проверил перевод". Пока отметки нет, текст изменён после перевода или перевод пуст, ответ не уходит. Клиент
// получает перевод с пометкой о машинном переводе, текст сотрудника остаётся в истории только для сотрудников.
// Модель вызывает фоновый процесс (решение 0361): кнопка ставит перевод, поле спрашивает итог раз в секунду до 40 с.

const POLL_MS = 1000;
const POLL_TRIES = 40;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type ReplyTranslationLabels = {
  button: string;
  busy: string;
  field: string;
  hint: string;
  reviewed: string;
  stale: string;
  remove: string;
  /** Фоновый процесс не ответил за 40 с. */
  timeout: string;
};

type Translation = { text: string; original: string; locale: string };

export function ReplyTranslationField({ number, body, labels, onBlockedChange }: { number: number; body: string; labels: ReplyTranslationLabels; onBlockedChange: (blocked: boolean) => void }) {
  const id = useId();
  const [pending, start] = useTransition();
  const [translation, setTranslation] = useState<Translation | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stale = translation !== null && translation.original.trim() !== body.trim();
  const blocked = translation !== null && (!reviewed || stale || translation.text.trim() === '');
  useEffect(() => onBlockedChange(blocked), [blocked, onBlockedChange]);
  useEffect(() => () => onBlockedChange(false), [onBlockedChange]);

  const translate = () =>
    start(async () => {
      const original = body;
      const requested = await translateReplyAction(number, original);
      if ('error' in requested) {
        setError(requested.error);
        return;
      }
      let result: Awaited<ReturnType<typeof replyTranslationResultAction>> = { pending: true };
      for (let i = 0; i < POLL_TRIES && 'pending' in result; i++) {
        await wait(POLL_MS);
        result = await replyTranslationResultAction(requested.translationId);
      }
      if ('pending' in result) {
        setError(labels.timeout);
        return;
      }
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setError(null);
      setReviewed(false);
      setTranslation({ text: result.text, original, locale: result.locale });
    });

  return (
    <div className="flex flex-col gap-2" data-reply-translation="">
      <Button type="button" variant="secondary" size="small" className="self-start" disabled={pending || body.trim() === ''} aria-busy={pending || undefined} onClick={translate}>
        {pending ? labels.busy : labels.button}
      </Button>
      {error && (
        <p role="status" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {translation && (
        <div className="flex flex-col gap-2 rounded-control border border-border bg-card-soft p-3">
          <input type="hidden" name="translationLocale" value={translation.locale} />
          <Label htmlFor={`${id}-text`}>{labels.field}</Label>
          <Textarea
            id={`${id}-text`}
            name="translatedBody"
            maxLength={12000}
            value={translation.text}
            onChange={(event) => setTranslation({ ...translation, text: event.target.value })}
            className="min-h-24 bg-card"
            aria-describedby={`${id}-hint`}
          />
          <p id={`${id}-hint`} className="text-sm text-muted-foreground">
            {labels.hint}
          </p>
          {stale && (
            <p role="status" className="text-sm text-destructive" data-translation-stale="">
              {labels.stale}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex min-h-control items-center gap-3 text-sm">
              <Checkbox name="translationReviewed" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />
              {labels.reviewed}
            </label>
            <Button
              type="button"
              variant="secondary"
              size="small"
              onClick={() => {
                setTranslation(null);
                setReviewed(false);
              }}
            >
              {labels.remove}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
