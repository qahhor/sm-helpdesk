'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { submitContact } from './actions';

export function QualityDraft({
  children,
  errors,
  kind,
  label,
  preview,
  draft,
  insufficient,
  criteria,
  save,
  draftHint,
}: {
  children: ReactNode;
  errors: Record<string, string>;
  kind: 'review' | 'dispute';
  label: string;
  preview: string;
  draft: string;
  insufficient: string;
  criteria: readonly string[];
  save: string;
  draftHint: string;
}) {
  const [result, setResult] = useState<string>();
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <form
      className="grid min-w-0 gap-3"
      onChange={() => {
        setResult(undefined);
        setError(undefined);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        const button = (event.nativeEvent as SubmitEvent).submitter;
        if (kind === 'review' && button instanceof HTMLButtonElement && button.value === 'reviewDraft') {
          data.set('kind', 'reviewDraft');
          start(async () => setError(await submitContact(data)));
          return;
        }
        data.set('kind', kind);
        if (kind === 'review' && !result) {
          const grades = criteria
            .map((k) => data.get(k))
            .filter(Boolean)
            .map(Number);
          const range = data.get('from') !== '' && !!data.get('to') && Number(data.get('from')) < Number(data.get('to'));
          const evidence = !!data.get('messageId') || (range && data.get('speaker') === 'staff' && !!data.get('language'));
          const empty = !data.get('from') && !data.get('to') && !data.get('speaker') && !data.get('language');
          if (
            grades.length === 0 &&
            !data.has('critical') &&
            !data.get('messageId') &&
            (empty || (range && data.get('speaker')))
          ) {
            setResult(insufficient);
          } else if (grades.length === criteria.length && evidence) {
            setResult((data.has('critical') ? 0 : grades.reduce((sum, n) => sum + n, 0) * 10) + '%');
          } else setError('invalid');
          return;
        }
        setError(undefined);
        start(async () => setError(await submitContact(data)));
      }}
    >
      {children}
      {result && (
        <strong role="status">
          {draft} · {result}
        </strong>
      )}
      {error && <Alert tone="danger">{errors[error]}</Alert>}
      <SubmitButton className="max-w-full justify-self-start whitespace-normal" disabled={pending} aria-busy={pending}>
        {kind === 'review' && !result ? preview : label}
      </SubmitButton>
      {kind === 'review' && (
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton variant="secondary" value="reviewDraft" formNoValidate disabled={pending} aria-busy={pending}>
            {save}
          </SubmitButton>
          <span className="text-sm text-muted-foreground">{draftHint}</span>
        </div>
      )}
    </form>
  );
}
