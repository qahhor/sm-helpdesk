'use client';

import { useActionState } from 'react';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { changeSubscription } from './actions';

/** Письма о релизах: кнопка с блокировкой повтора и итог рядом (план HDK3, Ж3; HDK2 Д19). */
export function SubscribeForm({ subscribed, labels }: { subscribed: boolean; labels: { subscribe: string; unsubscribe: string; on: string; off: string } }) {
  const [done, action] = useActionState(async () => {
    await changeSubscription(!subscribed);
    return subscribed ? 'off' : 'on';
  }, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <SubmitButton variant="secondary">{subscribed ? labels.unsubscribe : labels.subscribe}</SubmitButton>
      <span role="status" className="text-sm">{done && labels[done]}</span>
    </form>
  );
}
