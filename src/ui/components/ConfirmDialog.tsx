'use client';

import { type ReactNode, useSyncExternalStore } from 'react';
import { cn } from '@/ui/cn';
import { Button, buttonVariants } from './button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './dialog';
import { SubmitButton } from './SubmitButton';

// Подтверждение опасного действия (план U1, решение 7; решение 0298) одним способом вместо двух (аудит 08.12.2026,
// Н-14): окно у кнопки, фокус внутри, Esc закрывает. Запасной вариант без скриптов внутри компонента: пока страница
// не ожила (скрипты не загрузились или выключены), кнопка раскрывает блок с той же формой подтверждения (details).
// Действие и скрытые поля задаёт страница; отправка обычной формой, поэтому работает и без скриптов.

const subscribeNothing = () => () => {};

export type ConfirmDialogLabels ={ open: string; title: string; text: string; confirm: string; cancel: string; close: string };

export function ConfirmDialog({
  action,
  fields,
  labels,
  tone = 'danger',
  triggerVariant,
  size = 'default',
  className,
}: {
  action: string | ((form: FormData) => void | Promise<void>);
  /** Скрытые поля формы: идентификаторы записи и значение действия. */
  fields: Record<string, string>;
  labels: ConfirmDialogLabels;
  /** danger: удаление, отзыв доступа, обезличивание; primary: обратимое, но заметное действие. */
  tone?: 'danger' | 'primary';
  triggerVariant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  /** Размер кнопки, открывающей подтверждение: small в строке таблицы (участники организации). */
  size?: 'default' | 'small';
  className?: string;
}) {
  // На сервере и при оживлении страницы false (запасной вариант), после оживления true (окно).
  const enhanced = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const trigger = triggerVariant ?? (tone === 'danger' ? 'danger' : 'secondary');
  const form = (cancel: ReactNode) => (
    <form action={action} className="flex flex-wrap justify-end gap-2">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {cancel}
      <SubmitButton variant={tone}>{labels.confirm}</SubmitButton>
    </form>
  );

  if (!enhanced) {
    return (
      <details className={cn('group', className)}>
        <summary className={cn(buttonVariants({ variant: trigger, size }), 'cursor-pointer list-none self-start')}>{labels.open}</summary>
        <div role="group" aria-label={labels.title} className="mt-3 flex flex-col gap-3 rounded-card border border-border bg-card p-4">
          <p className="font-semibold">{labels.title}</p>
          <p className="text-sm text-secondary-foreground">{labels.text}</p>
          {form(null)}
        </div>
      </details>
    );
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant={trigger} size={size} className={cn('self-start', className)}>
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
