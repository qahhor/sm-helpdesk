'use client';

import { type ReactNode, useEffect, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { AgentMark } from '@/ui/components/AgentMark';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { transferAction } from './routing-actions';
import { DialogActionForm } from './TicketActionForm';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TRANSFER_OPEN } from './transfer-event';
import { Checkbox } from '@/ui/components/checkbox';

// Передача на вторую линию (FR-LINE-03, 8.12): окно поверх обращения, три обязательных поля, без них кнопка
// неактивна. Памятка первой линии для модуля и типа с флажками (FR-LINE-10), срок перед клиентом не меняется
// (FR-LINE-05). Сервис проверяет те же поля сам. С вехи K4 (KB-54) на месте памятки опубликованный регламент: ссылка
// на статью и флажки из его пунктов; пока регламент не опубликован, прежняя памятка.

export type TransferLabels = {
  open: string;
  title: string;
  reason: string;
  reasonHint: string;
  playbook: string | null;
  noPlaybook: string;
  playbooksLink: string;
  checked: string;
  needed: string;
  deadline: string;
  cancel: string;
  submit: string;
  close: string;
  /** Черновик записки AI-сотрудника (веха M8b, решение 19): заголовок, пометка и пояснение. */
  memoTitle: string;
  memoMark: string;
  memoHint: string;
};

type Props = {
  number: number;
  reasons: { value: string; label: string }[];
  items: string[];
  labels: TransferLabels;
  /** Последняя записка второй линии AI-сотрудника: только показ, поля передачи она не заполняет. */
  agentMemo?: string | null;
  /** Опубликованный регламент вместо памятки (KB-54, веха K4): ссылка на статью; флажки из его пунктов в items. */
  regulation?: ReactNode;
  /** Короткая подпись кнопки в шапке обращения ("Передать"); полное название labels.open остаётся её именем. */
  triggerLabel?: string;
};

export function TransferDialog({ number, reasons, items, labels, agentMemo, regulation, triggerLabel }: Props) {
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState('');
  const [needed, setNeeded] = useState('');
  // Окно открывает и кнопка "На вторую линию" у поля ответа (решение 0389 п.32): одно окно на странице.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(TRANSFER_OPEN, onOpen);
    return () => window.removeEventListener(TRANSFER_OPEN, onOpen);
  }, []);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary" className={triggerLabel ? undefined : 'w-full'} aria-label={triggerLabel ? labels.open : undefined}>
          {triggerLabel ?? labels.open}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={labels.close}>
        <DialogTitle>{labels.title}</DialogTitle>
        {agentMemo && (
          <section className="flex flex-col gap-1 rounded-control border border-border bg-card-soft p-3 text-sm" data-agent-memo="">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {labels.memoTitle}
              <AgentMark label={labels.memoMark} />
            </p>
            <p className="whitespace-pre-wrap break-words">{agentMemo}</p>
            <p className="text-xs text-secondary-foreground">{labels.memoHint}</p>
          </section>
        )}
        <DialogActionForm action={transferAction} onDone={() => setOpen(false)} className="flex flex-col gap-4">
          <input type="hidden" name="number" value={number} />
          <div className="flex flex-col gap-1">
            <Label htmlFor="transfer-reason">{labels.reason}</Label>
            <Select id="transfer-reason" name="reason" required value={reason} onChange={(event) => setReason(event.target.value)}>
              <option value="">{labels.reasonHint}</option>
              {reasons.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">{labels.playbook ?? labels.noPlaybook}</legend>
            {regulation}
            {items.map((item) => (
              <label key={item} className="inline-flex min-h-control items-center gap-3 text-sm">
                <Checkbox name="checklist" value={item} />
                {item}
              </label>
            ))}
            <Link href="/agent/playbooks" className="text-sm text-link underline-offset-2 hover:underline">
              {labels.playbooksLink}
            </Link>
          </fieldset>
          <div className="flex flex-col gap-1">
            <Label htmlFor="transfer-checked">{labels.checked}</Label>
            <Textarea id="transfer-checked" name="checked" required maxLength={2000} value={checked} onChange={(event) => setChecked(event.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="transfer-needed">{labels.needed}</Label>
            <Textarea id="transfer-needed" name="needed" required maxLength={2000} value={needed} onChange={(event) => setNeeded(event.target.value)} />
          </div>
          <DialogDescription>{labels.deadline}</DialogDescription>
          <div className="flex flex-wrap justify-end gap-2">
            <DialogClose asChild>
              <Button type="button" variant="secondary">
                {labels.cancel}
              </Button>
            </DialogClose>
            {/* Кнопка доступна всегда (HDT2, И24): незаполненное поле объясняет проверка браузера у самого поля. */}
            <SubmitButton>{labels.submit}</SubmitButton>
          </div>
        </DialogActionForm>
      </DialogContent>
    </Dialog>
  );
}
