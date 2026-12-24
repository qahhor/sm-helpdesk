'use client';

import { useActionState, useState } from 'react';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { rotateSecretAction, type SecretState } from './actions';
import { type SecretLabels, SecretOnce } from './SecretOnce';
import { SubmitButton } from '@/ui/components/SubmitButton';

// Смена секрета подписи с подтверждением (план M8, решение 9): прежний секрет перестаёт действовать сразу, новый
// показывается один раз вместо кнопки.

export type RotateLabels = { open: string; title: string; text: string; confirm: string; cancel: string; close: string; reauth: string; set: string; secret: SecretLabels };

const START: SecretState = {};

export function RotateSecret({ endpointId, labels, reauthHref }: { endpointId: string; labels: RotateLabels; reauthHref: string }) {
  const [state, action, pending] = useActionState(rotateSecretAction, START);
  const [open, setOpen] = useState(false);
  if (state.secret) return <SecretOnce secret={state.secret} labels={labels.secret} />;
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-secondary-foreground">{labels.set}</p>
      {state.error && (
        <FocusNotice trigger={state} className="scroll-mt-header">
        <Alert tone="danger">
          {state.error}
          {state.reauth && (
            <>
              {' '}
              <a href={reauthHref} className="font-semibold underline">
                {labels.reauth}
              </a>
            </>
          )}
        </Alert>
        </FocusNotice>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="secondary" disabled={pending}>{labels.open}</Button>
        </DialogTrigger>
        <DialogContent closeLabel={labels.close}>
          <DialogTitle>{labels.title}</DialogTitle>
          <DialogDescription>{labels.text}</DialogDescription>
          <form action={data => { setOpen(false); action(data); }} className="flex flex-wrap justify-end gap-2">
            <input type="hidden" name="endpointId" value={endpointId} />
            <DialogClose asChild>
              <Button variant="secondary">{labels.cancel}</Button>
            </DialogClose>
            <SubmitButton variant="danger" disabled={pending}>
              {labels.confirm}
            </SubmitButton>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
