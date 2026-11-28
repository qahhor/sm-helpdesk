'use client';

import { Info } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { type KnowledgeMarkError, type KnowledgeMarkState, markKnowledgeAction, unmarkKnowledgeAction } from './knowledge-actions';

// Форма блока "Ответ уже был в знаниях": отметить решением (номер или ссылка) или снять отметку. После удачного
// действия страница перечитывается, ошибка показывается в блоке. Напоминание после решения вопроса (решение 0184):
// "Отметить решение" переводит фокус в поле формы, "Не было в знаниях" (или Escape) закрывает напоминание и ничего
// не пишет; фокус переходит на блок.

export type KnowledgeReminderLabels = { text: string; mark: string; dismiss: string };
export type KnowledgeMarkLabels = { label: string; hint: string; submit: string; remove: string; reminder: KnowledgeReminderLabels | null; errors: Record<KnowledgeMarkError, string> };

const START: KnowledgeMarkState = { status: 'idle' };

export function KnowledgeMarkForm({ number, marked, labels }: { number: number; marked: boolean; labels: KnowledgeMarkLabels }) {
  const router = useRouter();
  const [markState, mark, marking] = useActionState(markKnowledgeAction, START);
  const [unmarkState, unmark, unmarking] = useActionState(unmarkKnowledgeAction, START);
  useEffect(() => {
    if (markState.status === 'done' || unmarkState.status === 'done') router.refresh();
  }, [markState, unmarkState, router]);
  // Ошибка той формы, которая сейчас показана: после удачного действия прежняя ошибка другой формы не видна.
  const shown = marked ? unmarkState : markState;
  const error = shown.status === 'error' ? shown.code : null;
  const hidden = <input type="hidden" name="number" value={number} />;
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [dismissed, setDismissed] = useState(false);
  const reminder = !marked && !dismissed ? labels.reminder : null;
  const dismiss = () => {
    setDismissed(true);
    root.current?.closest<HTMLElement>('[data-testid="knowledge-mark"]')?.focus();
  };
  return (
    <div ref={root} className="flex flex-col gap-2">
      {reminder && (
        <div
          role="status"
          data-testid="knowledge-reminder"
          className="flex items-start gap-2 rounded-control border border-border bg-card-soft px-3 py-2 text-sm text-foreground"
          onKeyDown={(event) => {
            if (event.key === 'Escape') dismiss();
          }}
        >
          <Info className="mt-0.5 size-5 shrink-0 text-secondary-foreground" aria-hidden />
          <div className="flex min-w-0 flex-col items-start gap-2">
            <p>{reminder.text}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="small"
                onClick={() => {
                  field.current?.scrollIntoView({ block: 'center' });
                  field.current?.focus();
                }}
              >
                {reminder.mark}
              </Button>
              <Button type="button" variant="ghost" size="small" onClick={dismiss}>
                {reminder.dismiss}
              </Button>
            </div>
          </div>
        </div>
      )}
      {error && <Alert tone="danger">{labels.errors[error]}</Alert>}
      {marked ? (
        <form action={unmark}>
          {hidden}
          <Button type="submit" variant="ghost" size="small" disabled={unmarking}>
            {labels.remove}
          </Button>
        </form>
      ) : (
        <form action={mark} className="flex flex-col gap-1">
          {hidden}
          <label htmlFor="ticket-knowledge" className="text-xs font-medium text-secondary-foreground">
            {labels.label}
          </label>
          <Input ref={field} id="ticket-knowledge" name="solution" required maxLength={500} inputMode="url" aria-describedby="ticket-knowledge-hint" />
          <p id="ticket-knowledge-hint" className="text-xs text-muted-foreground">
            {labels.hint}
          </p>
          <Button type="submit" variant="secondary" size="small" className="self-start" disabled={marking}>
            {labels.submit}
          </Button>
        </form>
      )}
    </div>
  );
}
