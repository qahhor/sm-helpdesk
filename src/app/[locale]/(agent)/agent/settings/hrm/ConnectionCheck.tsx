'use client';

import { useActionState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { checkHrmAction } from './actions';

type Result = Awaited<ReturnType<typeof checkHrmAction>>;

export function ConnectionCheck({ label, messages }: { label: string; messages: Record<Result, string> }) {
  const [result, action, pending] = useActionState<Result | null>(checkHrmAction, null);
  return (
    <form action={action} className="flex flex-col items-start gap-2">
      <SubmitButton variant="secondary" size="small">
        <RefreshCw className="size-4" aria-hidden />{label}
      </SubmitButton>
      {!pending && result && <Alert tone={result === 'ok' ? 'success' : 'danger'}>{messages[result]}</Alert>}
    </form>
  );
}
