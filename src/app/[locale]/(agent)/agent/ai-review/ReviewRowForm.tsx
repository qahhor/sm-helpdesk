'use client';

import { useActionState, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, RotateCw } from 'lucide-react';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { submitKept } from '@/ui/submit-kept';
import { type ReviewRowState, reviewAiAnswerState } from './actions';
import type { ReviewResult } from './desk';
import { ReviewUpdates } from './ReviewWorkspace';

export type ReviewRowLabels = {
  choose: string; save: string; saved: string; aria: string; pending: string; reload: string; edited: string;
  results: Record<string,string>;
  errors: Record<'forbidden' | 'invalid_input' | 'conflict',string>;
};

export function ReviewRowForm({runId,current,labels}: {
  runId: string; current: ReviewResult | null; labels: ReviewRowLabels;
}) {
  const [state, action, saving] = useActionState(reviewAiAnswerState, {status:'idle',error:null,result:current} satisfies ReviewRowState);
  const [draft, setDraft] = useState<string | null>(null);
  const router = useRouter();
  const report = useContext(ReviewUpdates);
  const saved = state.result;
  const dirty = draft !== null && draft !== (saved ?? '');
  const conflict = state.error === 'conflict';
  useEffect(() => {
    if (state.status === 'saved' && saved) report?.(runId,current,saved);
  },[state.status, saved, report, runId, current]);

  return (
    <form action={action} onSubmit={event => submitKept(event, action)}
      className="flex min-w-0 flex-col items-start gap-2" data-review-run={runId}>
      <input type="hidden" name="runId" value={runId}/>
      <input type="hidden" name="expected" value={saved ?? ''}/>
      <StatusLabel tone={saved ? 'teal' : 'orange'} className="max-w-full whitespace-normal">
        {saved ? labels.results[saved] : labels.pending}
      </StatusLabel>
      <Select name="result" required defaultValue={saved ?? ''} disabled={saving || conflict} aria-label={labels.aria}
        className="w-full min-w-0 text-sm" onChange={event => setDraft(event.currentTarget.value)}>
        <option value="" disabled>{labels.choose}</option>
        {Object.entries(labels.results).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </Select>
      {!conflict && <SubmitButton variant={dirty ? 'primary':'secondary'} size="small" disabled={saving || (draft !== null && !dirty)}>
        <Check aria-hidden className="size-4"/>{labels.save}
      </SubmitButton>}
      <span role="status" className="text-xs wrap-anywhere empty:hidden">
        {state.status === 'error' && state.error
          ? <span className="text-destructive-on-bg">{labels.errors[state.error]}</span>
          : dirty ? <span className="text-secondary-foreground">{labels.edited}</span>
          : state.status === 'saved' && <span className="text-label-teal-fg">{labels.saved}</span>}
      </span>
      {conflict && <button type="button" onClick={() => router.refresh()}
        className="inline-flex min-h-control-small items-center gap-1.5 rounded-control text-sm text-link hover:underline">
        <RotateCw className="size-4" aria-hidden/>{labels.reload}
      </button>}
    </form>
  );
}
