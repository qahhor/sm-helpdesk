'use client';

import { useActionState, type ReactNode } from 'react';
import { SubmitButton } from '@/ui/components/SubmitButton';

export function ReviewForm({ save, children, labels }: {
  save: (form: FormData) => Promise<boolean>;
  children: ReactNode;
  labels: { save: string; success: string; error: string };
}) {
  const [result, action, pending] = useActionState(async (_: boolean | null, form: FormData) => save(form), null);
  return <form action={action} className="flex min-w-0 flex-wrap items-end gap-2 text-sm">
    {children}
    <SubmitButton disabled={pending}>{labels.save}</SubmitButton>
    <span role="status" className={result === false ? 'text-destructive' : 'text-secondary-foreground'}>
      {!pending && result !== null && (result ? labels.success : labels.error)}
    </span>
  </form>;
}
