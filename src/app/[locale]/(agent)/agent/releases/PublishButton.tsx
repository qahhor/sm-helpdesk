'use client';

import { useActionState } from 'react';

import { publishReleaseAction } from './actions/publish';
import { SubmitButton } from '@/ui/components/SubmitButton';

type Labels = Record<'publish' | 'failed' | 'notReady' | 'conflict' | 'audienceConflict' | 'success', string>;

export function PublishButton({ locale, releaseId, revision, labels }: {locale: string; releaseId: string; revision: number; labels: Labels}) {
  const [result, submit, pending] = useActionState(
    async () => publishReleaseAction(locale, releaseId, revision), null,
  );
  return <form action={submit} className="flex min-w-0 flex-col items-start gap-2">
    <SubmitButton className="h-auto min-h-control max-w-full whitespace-normal py-2" disabled={pending}>{labels.publish}</SubmitButton>
    {result && <p role="status" className="text-sm">{labels[result]}</p>}
  </form>;
}
