'use client';

import { useState } from 'react';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { mergeAction } from './routing-actions';
import { DialogActionForm } from './TicketActionForm';
import { SubmitButton } from '@/ui/components/SubmitButton';

// Объединение дублей (FR-AG-07, решение 4): это обращение закрывается как дубль со ссылкой на основное.
// Номер основного проверяет сервис: та же организация, не само обращение, не закрытое, к конечному основному.

export type MergeLabels = { open: string; title: string; text: string; into: string; cancel: string; submit: string; close: string };

/** triggerClassName: вид кнопки по месту (пункт меню "Ещё" в шапке обращения). */
export function MergeDialog({ number, labels, triggerClassName = 'w-full' }: { number: number; labels: MergeLabels; triggerClassName?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary" className={triggerClassName}>
          {labels.open}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={labels.close}>
        <DialogTitle>{labels.title}</DialogTitle>
        <DialogDescription>{labels.text}</DialogDescription>
        <DialogActionForm action={mergeAction} onDone={() => setOpen(false)} className="flex flex-col gap-4">
          <input type="hidden" name="number" value={number} />
          <div className="flex flex-col gap-1">
            <Label htmlFor="merge-into">{labels.into}</Label>
            <Input id="merge-into" name="into" required maxLength={20} placeholder="SUP-1042" />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="secondary">
                {labels.cancel}
              </Button>
            </DialogClose>
            {/* Кнопка доступна всегда (HDT2, И24): пустое поле объясняет проверка браузера у самого поля. */}
            <SubmitButton>{labels.submit}</SubmitButton>
          </div>
        </DialogActionForm>
      </DialogContent>
    </Dialog>
  );
}
