'use client';

import { useActionState } from 'react';
import { Button } from '@/ui/components/button';
import { publishReleaseAction } from './actions/publish';

type Labels = Record<'publish' | 'failed' | 'notReady' | 'conflict' | 'audienceConflict' | 'success', string>;

export function PublishButton({ locale, releaseId, revision, labels }: {locale: string; releaseId: string; revision: number; labels: Labels}) {
  const [result, submit, pending] = useActionState(
    async () => publishReleaseAction(locale, releaseId, revision), null,
  );
  return <form action={submit}>
    <Button type="submit" disabled={pending}>{labels.publish}</Button>
    {result && <p role="status">{labels[result]}</p>}
  </form>;
}
