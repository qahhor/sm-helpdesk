'use client';

import { type ReactNode, useActionState, useEffect, useRef } from 'react';
import { FormError, revealError } from '@/ui/components/FormError';
import { submitKept } from '@/ui/submit-kept';
import { devSourceAction } from './actions';

export function TaskForm({ children }: { children: ReactNode }) {
  const [error, run, pending] = useActionState(devSourceAction, null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error && !pending) revealError(notice.current);
  }, [error, pending]);
  return (
    <form action={run} onSubmit={(event) => submitKept(event, run)} className="flex min-w-0 flex-col gap-3" data-testid="dev-create-form">
      {error && <FormError ref={notice}>{error}</FormError>}
      {children}
    </form>
  );
}
