'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef } from 'react';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Input } from '@/ui/components/input';
import { KNOWLEDGE_FIELD } from './KnowledgeReminder';
import { type KnowledgeMarkError, type KnowledgeMarkState, markKnowledgeAction, unmarkKnowledgeAction } from './knowledge-actions';

// Форма блока "Ответ уже был в знаниях": отметить решением (номер или ссылка) или снять отметку. После удачного
// действия страница перечитывается, фокус переходит на блок (форма сменилась, прежней кнопки нет), ошибка
// показывается в блоке. Напоминание после решения вопроса стоит вверху страницы (KnowledgeReminder).

export type KnowledgeMarkLabels = { label: string; hint: string; submit: string; remove: string; errors: Record<KnowledgeMarkError, string> };

const START: KnowledgeMarkState = { status: 'idle' };

export function KnowledgeMarkForm({ number, marked, labels }: { number: number; marked: boolean; labels: KnowledgeMarkLabels }) {
  const router = useRouter();
  const [markState, mark, marking] = useActionState(markKnowledgeAction, START);
  const [unmarkState, unmark, unmarking] = useActionState(unmarkKnowledgeAction, START);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (markState.status !== 'done' && unmarkState.status !== 'done') return;
    root.current?.closest<HTMLElement>('[data-testid="knowledge-mark"]')?.focus();
    router.refresh();
  }, [markState, unmarkState, router]);
  // Ошибка той формы, которая сейчас показана: после удачного действия прежняя ошибка другой формы не видна.
  const shown = marked ? unmarkState : markState;
  const error = shown.status === 'error' ? shown.code : null;
  const hidden = <input type="hidden" name="number" value={number} />;
  return (
    <div ref={root} className="flex flex-col gap-2">
      {error && <Alert tone="danger">{labels.errors[error]}</Alert>}
      {marked ? (
        <form action={unmark}>
          {hidden}
          <SubmitButton variant="ghost" size="small" disabled={unmarking}>
            {labels.remove}
          </SubmitButton>
        </form>
      ) : (
        <form action={mark} className="flex flex-col gap-1">
          {hidden}
          <label htmlFor="ticket-knowledge" className="text-xs font-medium text-secondary-foreground">
            {labels.label}
          </label>
          <Input id={KNOWLEDGE_FIELD} name="solution" required maxLength={500} inputMode="url" aria-describedby="ticket-knowledge-hint" />
          <p id="ticket-knowledge-hint" className="text-xs text-muted-foreground">
            {labels.hint}
          </p>
          <SubmitButton variant="secondary" size="small" className="self-start" disabled={marking}>
            {labels.submit}
          </SubmitButton>
        </form>
      )}
    </div>
  );
}
