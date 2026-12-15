'use client';

import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { Locale } from '@/i18n/locales';
import { FEEDBACK_COMMENT_MAX, FEEDBACK_REASONS, type FeedbackReason } from '@/modules/hdk/api/constants';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import { Textarea } from '@/ui/components/textarea';
import { useAnnounce } from './LiveStatus';

// Оценка статьи читателем (веха K3, задача В1; KB-03, KB-62; решение 0232): "Да" или "Нет", при "Нет" одна из четырёх
// причин. Одна форма на обе зоны. В открытой справке действия нет: форма шлёт POST /api/kb/feedback, сервер пишет
// оценку от посетителя без сессии. В кабинете страница передаёт серверное действие (оценка под актором клиента) и
// включает свободный текст. Тексты приходят параметром из messages/*.json (пространство kbFeedback).

export type FeedbackInput = { number: number; locale: Locale; helpful: boolean; reason?: FeedbackReason; comment?: string; sessionId?: string };
export type FeedbackResult = { ok: true; counted: boolean } | { ok: false; code: 'limited' | 'failed' };
/** Серверное действие кабинета. */
export type FeedbackAction = (input: FeedbackInput) => Promise<FeedbackResult>;

export type FeedbackLabels = {
  question: string;
  yes: string;
  no: string;
  reasonLegend: string;
  reasons: Record<FeedbackReason, string>;
  commentLabel: string;
  commentHint: string;
  send: string;
  back: string;
  thanks: string;
  thanksBad: string;
  already: string;
  failed: string;
  limited: string;
};

/** Оценка посетителя: тот же ответ, что у действия кабинета. Куки не нужны и не отправляются. */
async function sendPublic(input: FeedbackInput): Promise<FeedbackResult> {
  const { number, locale, helpful, reason } = input;
  const response = await fetch('/api/kb/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'omit',
    body: JSON.stringify({ number, locale, helpful, ...(reason ? { reason } : {}) }),
  });
  if (response.status === 429) return { ok: false, code: 'limited' };
  if (!response.ok) return { ok: false, code: 'failed' };
  const body = (await response.json()) as { counted?: unknown };
  return { ok: true, counted: body.counted === true };
}

/**
 * Итог оценки. "Да" принята: один взмах Теза 24 (UX-B-03, состояние "Готово"; план KB1, решение 4), без движения при
 * "меньше движения". Повторная оценка и "Нет": Тез неподвижен; после "Нет" страница показывает after (обращение).
 * live: своя живая область, если общей области страницы нет.
 */
export function FeedbackDone({ step, text, live, after }: { step: 'good' | 'bad' | 'already'; text: string; live: boolean; after?: ReactNode }) {
  if (step === 'bad')
    return (
      <div role={live ? 'status' : undefined} className="flex flex-col items-start gap-2" data-testid="article-feedback-done">
        <p className="font-medium">{text}</p>
        {after}
      </div>
    );
  return (
    <p role={live ? 'status' : undefined} className="inline-flex items-center gap-2 font-medium" data-testid="article-feedback-done">
      {step === 'good' && <TezMark size={24} motion="once" />}
      {text}
    </p>
  );
}

export function FeedbackForm({
  number,
  locale,
  labels,
  action,
  sessionId,
  withComment = false,
  after,
}: {
  /** Номер статьи. */
  number: number;
  /** Язык показанной копии (на запасном языке это язык копии, а не страницы). */
  locale: Locale;
  labels: FeedbackLabels;
  /** Кабинет: серверное действие. Открытая зона: не задаётся, оценка уходит на /api/kb/feedback. */
  action?: FeedbackAction;
  /** Сессия подсказки формы обращения (кабинет): её исход обновляется вместе с оценкой. */
  sessionId?: string | null;
  /** Поле свободного текста при плохой оценке: только кабинет. */
  withComment?: boolean;
  /** Что показать после плохой оценки, например ссылку "Создать обращение". */
  after?: ReactNode;
}) {
  const id = useId();
  const announce = useAnnounce();
  const [step, setStep] = useState<'ask' | 'reason' | 'good' | 'bad' | 'already'>('ask');
  // После "Нет" кнопка исчезает: фокус на группу причин, а не в начало страницы (HDK1 У10, WCAG 2.4.3).
  const reasons = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (step === 'reason') reasons.current?.focus();
  }, [step]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'limited' | 'failed' | null>(null);
  const [reason, setReason] = useState<FeedbackReason | null>(null);
  const [comment, setComment] = useState('');

  const send = async (helpful: boolean) => {
    setBusy(true);
    setError(null);
    const text = comment.trim();
    const input: FeedbackInput = {
      number,
      locale,
      helpful,
      ...(!helpful && reason ? { reason } : {}),
      ...(!helpful && withComment && text ? { comment: text } : {}),
      ...(sessionId ? { sessionId } : {}),
    };
    const result = await (action ?? sendPublic)(input).catch((): FeedbackResult => ({ ok: false, code: 'failed' }));
    setBusy(false);
    if (!result.ok) setError(result.code);
    else {
      const next = !result.counted ? 'already' : helpful ? 'good' : 'bad';
      setStep(next);
      // Общая живая область страницы статьи (LiveStatus), если она есть (находка U-M1).
      announce?.(next === 'good' ? labels.thanks : next === 'already' ? labels.already : labels.thanksBad);
    }
  };

  if (step === 'good' || step === 'already' || step === 'bad')
    return <FeedbackDone step={step} text={step === 'good' ? labels.thanks : step === 'bad' ? labels.thanksBad : labels.already} live={!announce} after={after} />;

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-q`} data-testid="article-feedback">
      {/* Вопрос и кнопки одной строкой (план U2, шаг U2-5в; холст, метка С8). */}
      <div data-feedback-row="" className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p id={`${id}-q`} className="flex-auto font-semibold">
          {labels.question}
        </p>
        {step === 'ask' && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => send(true)} className="min-w-22">
              <ThumbsUp className="size-4" aria-hidden="true" />
              {labels.yes}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setStep('reason')} className="min-w-22">
              <ThumbsDown className="size-4" aria-hidden="true" />
              {labels.no}
            </Button>
          </div>
        )}
      </div>
      {step === 'ask' ? null : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason && !busy) void send(false);
          }}
        >
          {/* Причины кнопками-метками: внутри обычные переключатели, выбранная метка на подложке выбора с контуром. */}
          <fieldset ref={reasons} tabIndex={-1} className="flex flex-wrap gap-2 outline-none">
            <legend className="mb-2 text-sm font-semibold text-foreground">{labels.reasonLegend}</legend>
            {FEEDBACK_REASONS.map((value) => (
              <label
                key={value}
                className="relative inline-flex min-h-control cursor-pointer items-center rounded-chip bg-card px-3.5 text-sm font-semibold shadow-hairline has-[:checked]:bg-selected has-[:checked]:text-selected-foreground has-[:checked]:shadow-primary-ring has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
              >
                <input type="radio" name={`${id}-reason`} value={value} required className="absolute inset-0 size-full cursor-pointer appearance-none rounded-chip outline-none" checked={reason === value} onChange={() => setReason(value)} />
                {labels.reasons[value]}
              </label>
            ))}
          </fieldset>
          {withComment && (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-comment`} className="text-sm font-medium text-foreground">
                {labels.commentLabel}
              </label>
              <Textarea id={`${id}-comment`} maxLength={FEEDBACK_COMMENT_MAX} value={comment} onChange={(event) => setComment(event.target.value)} aria-describedby={`${id}-hint`} />
              <p id={`${id}-hint`} className="text-sm text-muted-foreground">
                {labels.commentHint}
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !reason} aria-busy={busy || undefined}>
              {labels.send}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setStep('ask')}>
              {labels.back}
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive-on-bg">
          {error === 'limited' ? labels.limited : labels.failed}
        </p>
      )}
    </section>
  );
}
