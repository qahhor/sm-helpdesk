'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { Check, MessageSquareQuote } from 'lucide-react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { previewReview } from './review';
import { submitContact } from './actions';

export function UseMessage({ id, label }: { id:string; label:string }) {
  return <Button variant="secondary" type="button" className="h-auto min-h-control-small whitespace-normal text-xs"
    onClick={() => {
      const select = document.querySelector<HTMLSelectElement>('#review-grade select[name="messageId"]');
      if (!select || select.disabled) return;
      select.value = id;
      select.dispatchEvent(new Event('change',{ bubbles:true }));
      select.focus();
    }}>
    <MessageSquareQuote aria-hidden className="size-4 shrink-0" />{label}
  </Button>;
}

export function Rating({ name, value, label, unset, marks }: {name:string; value?:string; label:string; unset:string; marks:string[]}) {
  return <fieldset className="grid min-w-0 gap-1">
    <legend className="mb-1 text-sm font-semibold">{label}</legend>
    <div className="flex flex-wrap gap-1">
      {['','0','1','2'].map(n => (
        <label key={n} className="relative flex min-h-control-small min-w-control-small grow cursor-pointer items-center justify-center gap-1 rounded-control border border-border px-2 py-1 text-sm font-medium hover:border-ring has-checked:border-primary has-checked:bg-selected has-checked:text-selected-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring">
          <input type="radio" className="peer sr-only" name={name} value={n} defaultChecked={n === (value ?? '')} />
          <Check aria-hidden className="hidden size-3.5 shrink-0 peer-checked:inline" />
          <span>{n || unset}</span>
          {n && <span className="sr-only">{marks[Number(n)]}</span>}
        </label>
      ))}
    </div>
  </fieldset>;
}

export function QualityDraft({
  children, errors, kind, label, preview, draft, insufficient, criteria, save, draftHint,
  chat, strict, disputed, initialCount, enabled, texts,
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
  chat: boolean;
  strict: boolean;
  disputed: boolean;
  initialCount: number;
  enabled: boolean;
  texts: Record<string,string>;
}) {
  const w = (key:string) => texts[key];
  const [count, setCount] = useState(initialCount);
  const [edit, setEdit] = useState(0);
  const [result, setResult] = useState<string>();
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <form id="review-grade" className="grid min-w-0 gap-3"
      onChange={event => {
        const data = new FormData(event.currentTarget);
        setCount(criteria.filter(k => data.get(k)).length);
        if (result || error) setEdit(n => n + 1);
        setResult(undefined);
        setError(undefined);
      }}
      onSubmit={event => {
        event.preventDefault();
        if (pending) return;
        const form = event.currentTarget;
        const data = new FormData(form);
        const button = (event.nativeEvent as SubmitEvent).submitter;
        const saving = kind === 'review' && button instanceof HTMLButtonElement && button.value === 'reviewDraft';
        data.set('kind', saving ? 'reviewDraft' : kind);
        setError(undefined);
        if (kind === 'review' && !saving && !result) {
          const checked = previewReview(data,criteria,chat,strict,disputed);
          if ('error' in checked) {
            setError(w(checked.error));
            const field = form.querySelector<HTMLElement>('[name="' + checked.field + '"]');
            const group = field?.closest('details');
            if (group) group.open = true;
            field?.focus();
            return;
          }
          setResult(checked.score === null ? insufficient : checked.score + '%');
          return;
        }
        start(async () => {
          const failure = await submitContact(data);
          if (failure) setError(errors[failure] ?? errors.invalid);
        });
      }}
    >
      {enabled && <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{w('criteria')}</strong>
        <span className="text-sm font-medium tabular-nums text-muted-foreground" role="status">
          {w('filled')} · {count}/{criteria.length}
        </span>
      </div>}
      {error && <Alert tone="danger">{error}</Alert>}
      <fieldset disabled={pending} className="grid min-w-0 gap-3">{children}</fieldset>
      {result && <div role="status" className="rounded-control bg-selected p-3 text-selected-foreground">
        <strong className="block text-lg">{result}</strong>{draft}
      </div>}
      <div className="flex flex-wrap gap-2">
        {/* Повтор после правки доступен сразу. Двойной щелчок по предпросмотру не публикует оценку. */}
        <SubmitButton key={edit} className="h-auto min-h-control max-w-full whitespace-normal" disabled={pending} aria-busy={pending}>
          {kind === 'review' && !result ? preview : label}
        </SubmitButton>
        {kind === 'review' && <SubmitButton variant="secondary" value="reviewDraft" formNoValidate disabled={pending} aria-busy={pending}
          className="h-auto min-h-control max-w-full whitespace-normal">{save}</SubmitButton>}
      </div>
      {kind === 'review' && <span className="text-sm text-muted-foreground">{draftHint}</span>}
    </form>
  );
}
