'use client';

import { useState } from 'react';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { returnAction, salesTransferAction } from './routing-actions';
import { SubmitButton } from '@/ui/components/SubmitButton';

// Возврат на первую линию с пояснением (FR-LINE-04): вторая линия, care и admin. Без пояснения кнопка неактивна.
// salesTo: та же форма передаёт в продажи или возвращает обращение продаж поддержке (EXT1-5, решение 0348).

export type ReturnLabels = { open: string; title: string; explanation: string; cancel: string; submit: string; close: string };

/** triggerClassName: вид кнопки по месту (пункт меню "Ещё" в шапке обращения). */
export function ReturnDialog({ number, labels, triggerClassName = 'w-full', salesTo }: { number: number; labels: ReturnLabels; triggerClassName?: string; salesTo?: 'sales' | 'l1' }) {
  const [explanation, setExplanation] = useState('');
  const fieldId = salesTo ? `sales-move-explanation` : 'return-explanation';
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="secondary" className={triggerClassName}>
          {labels.open}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={labels.close}>
        <DialogTitle>{labels.title}</DialogTitle>
        <form action={salesTo ? salesTransferAction : returnAction} className="flex flex-col gap-4" data-sales-move={salesTo}>
          <input type="hidden" name="number" value={number} />
          {salesTo && <input type="hidden" name="to" value={salesTo} />}
          <div className="flex flex-col gap-1">
            <Label htmlFor={fieldId}>{labels.explanation}</Label>
            <Textarea
              id={fieldId}
              name="explanation"
              required
              maxLength={2000}
              value={explanation}
              onChange={(event) => setExplanation(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="secondary">
                {labels.cancel}
              </Button>
            </DialogClose>
            <SubmitButton disabled={explanation.trim() === ''}>
              {labels.submit}
            </SubmitButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
