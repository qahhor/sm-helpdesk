'use client';

import { useActionState } from 'react';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { submitKept } from '@/ui/submit-kept';
import { type ReviewRowState, reviewAiAnswerState } from './actions';

// Итог разбора одной строки (HDA1, часть Д, находка У6): неразобранная строка без выбранного итога, сохранение без
// перезагрузки страницы, итог и ошибка у самой строки. HDA2, У1 (решение 0568): форма отправляется submitKept, и
// после "Итог разбора сохранён" список хранит выбранный итог, а не сбрасывается к "Выберите итог"; сохранённый итог
// становится ожидаемым (expected) для следующего сохранения.

export type ReviewRowLabels = { choose: string; save: string; saved: string; aria: string; results: Record<string, string>; errors: Record<'forbidden' | 'invalid_input' | 'conflict', string> };

export function ReviewRowForm({ runId, current, labels }: { runId: string; current: string | null; labels: ReviewRowLabels }) {
  const [state, action] = useActionState(reviewAiAnswerState, { status: 'idle', error: null, result: current } satisfies ReviewRowState);
  // Последний сохранённый итог: после ошибки остаётся прежним.
  const value = state.result;
  return (
    <form action={action} onSubmit={(event) => submitKept(event, action)} className="flex flex-wrap items-center gap-2" data-review-run={runId}>
      <input type="hidden" name="runId" value={runId} />
      <input type="hidden" name="expected" value={value ?? ''} />
      <Select name="result" required defaultValue={value ?? ''} aria-label={labels.aria}>
        <option value="" disabled>
          {labels.choose}
        </option>
        {Object.entries(labels.results).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </Select>
      <SubmitButton variant="secondary" size="small">
        {labels.save}
      </SubmitButton>
      <span role="status" className="text-sm">
        {state.status === 'saved' && <span className="text-secondary-foreground">{labels.saved}</span>}
        {state.status === 'error' && state.error && <span className="text-destructive">{labels.errors[state.error]}</span>}
      </span>
    </form>
  );
}
