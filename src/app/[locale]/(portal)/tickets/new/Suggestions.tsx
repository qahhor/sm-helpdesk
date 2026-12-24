'use client';

import { useEffect, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { SUGGEST_DEBOUNCE_MS, SUGGEST_QUERY_MAX } from '@/modules/hdk/api/constants';
import { Button } from '@/ui/components/button';
import { type SuggestItem, type SuggestResult, suggestAction, suggestNotHelpedAction } from './actions';

// Блок "Похоже, это уже решали" (экран 8.3, FR-SOL-08..13; план M5, задача 10). Запрос уходит через 400 мс после
// последнего символа, ответ старее последнего запроса отбрасывается. Код намеренно маленький: страница укладывается
// в бюджет скриптов телефона (ТЗ 8.9). Ссылка на решение несёт сессию формы (?s=): исход пишется в ту же строку.

// Задержка и предел длины из pref.ts: те же числа держит сервер подсказки (план HDK2, К22).
const DELAY_MS = SUGGEST_DEBOUNCE_MS;
const MIN = 3;
const MAX = SUGGEST_QUERY_MAX;

export type SuggestLabels = { title: string; exact: string; notHelped: string };
export type SuggestFeedback = { pending: string; empty: string; unavailable: string };

export function Suggestions({
  text,
  moduleId,
  sessionId,
  open,
  labels,
  onChange,
  onNotHelped,
  onProblem,
  feedback,
}: {
  text: string;
  moduleId: string;
  sessionId: string;
  open: boolean;
  labels: SuggestLabels;
  onChange: (shown: boolean) => void;
  onNotHelped: () => void;
  /** Известная проблема по сигнатуре текста (план M5c): баннер рисует форма над полями. */
  onProblem?: (problem: SuggestResult['knownProblem']) => void;
  /** Главная показывает состояние поиска, даже когда статей нет. */
  feedback?: SuggestFeedback;
}) {
  const [result, setResult] = useState<{ query: string; moduleId: string; sessionId: string; items: SuggestItem[] | null }>();
  const query = text.trim().slice(0, MAX);
  const current = result?.query === query && result.moduleId === moduleId && result.sessionId === sessionId ? result : null;
  const visible = query.length >= MIN ? current?.items ?? [] : [];
  const shown = visible.length > 0;
  const message = feedback && query.length >= MIN && !shown
    ? !current ? feedback.pending : current.items ? feedback.empty : feedback.unavailable
    : null;

  useEffect(() => {
    if (query.length < MIN) return;
    let active = true;
    const timer = setTimeout(() => {
      suggestAction({ text: query, sessionId, moduleId: moduleId || null })
        .catch(() => null)
        .then((found) => {
          if (!active) return;
          setResult({ query, moduleId, sessionId, items: found?.items ?? null });
          onProblem?.(found?.knownProblem ?? null);
        });
    }, DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, moduleId, sessionId, onProblem]);

  // Родитель сворачивает поля, пока подсказка видна.
  useEffect(() => onChange(shown), [shown, onChange]);

  return (
    <div aria-live="polite" className="empty:sr-only">
      {message && <p className="text-sm text-secondary-foreground">{message}</p>}
      {shown && (
        <section aria-labelledby="suggest-title" className="flex flex-col gap-2" data-testid="suggestions">
          <h2 id="suggest-title" className="font-semibold">
            {labels.title}
          </h2>
          <ul className="solution-links">
            {visible.map((item) => (
              <li key={item.number}>
                <Link href={`/help/a/${item.number}-${item.slug}?s=${sessionId}`}>
                  {item.exact && <span>{labels.exact}</span>}
                  <strong>{item.title}</strong>
                  {item.orgLabel && <span>{item.orgLabel}</span>}
                </Link>
              </li>
            ))}
          </ul>
          {!open && (
            <Button
              type="button"
              variant="secondary"
              className="tablet:self-start"
              onClick={() => {
                onNotHelped();
                void suggestNotHelpedAction({ sessionId }).catch(() => undefined);
              }}
            >
              {labels.notHelped}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}
