'use client';

import { type ReactNode, useId, useState, useSyncExternalStore } from 'react';
import { Button, buttonVariants } from '@/ui/components/button';
import { useDeferredDialog } from '@/ui/components/use-deferred-dialog';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { requestCloseAction } from './actions';

// "Вопрос больше не актуален" (аудит удобства 06.12.2026, К2; решение 0317): клиент просит закрыть открытое обращение,
// статус не меняется, закрывает сотрудник. Окно с необязательной причиной; без скриптов та же форма в раскрывающемся
// блоке, как у ConfirmDialog.

const subscribeNothing = () => () => {};

export type CloseRequestLabels = { open: string; title: string; text: string; reason: string; submit: string; cancel: string; close: string };

/** Причина до 2000 знаков: столько же, сколько у ответа при повторном открытии. */
const REASON_MAX = 2000;

export function CloseRequestDialog({ number, labels }: { number: number; labels: CloseRequestLabels }) {
  const enhanced = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const id = useId();
  const [open, setOpen] = useState(false);
  const deferred = useDeferredDialog(() => setOpen(true));
  const form = (cancel: ReactNode) => (
    <form action={requestCloseAction} className="flex flex-col gap-3">
      <input type="hidden" name="number" value={number} />
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-reason`}>{labels.reason}</Label>
        <Textarea id={`${id}-reason`} name="body" rows={3} maxLength={REASON_MAX} />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {cancel}
        <SubmitButton variant="primary">{labels.submit}</SubmitButton>
      </div>
    </form>
  );

  if (!enhanced || deferred.failed) {
    return (
      <details className="group" open={deferred.failed || undefined}>
        <summary className={buttonVariants({ variant: 'ghost', className: 'cursor-pointer list-none self-start' })}>{labels.open}</summary>
        <div role="group" aria-label={labels.title} className="mt-3 flex flex-col gap-3 rounded-card border border-border bg-card p-4">
          <p className="font-semibold">{labels.title}</p>
          <p className="text-sm text-secondary-foreground">{labels.text}</p>
          {form(null)}
        </div>
      </details>
    );
  }

  if (!deferred.dialog) {
    return <Button {...deferred.trigger} variant="ghost" className="self-start">{labels.open}</Button>;
  }
  const { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } = deferred.dialog;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" className="self-start">
          {labels.open}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={labels.close}>
        <DialogTitle>{labels.title}</DialogTitle>
        <DialogDescription>{labels.text}</DialogDescription>
        {form(
          <DialogClose asChild>
            <Button variant="secondary">{labels.cancel}</Button>
          </DialogClose>,
        )}
      </DialogContent>
    </Dialog>
  );
}
