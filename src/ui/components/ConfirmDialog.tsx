'use client';

import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useFormStatus } from 'react-dom';
import { cn } from '@/ui/cn';
import { Button, buttonVariants } from './button';
import { useDeferredDialog } from './use-deferred-dialog';
import { SubmitButton } from './SubmitButton';

// Подтверждение опасного действия (план U1, решение 7; решение 0298) одним способом вместо двух (аудит 08.12.2026,
// Н-14): окно у кнопки, фокус внутри, Esc закрывает. Запасной вариант без скриптов внутри компонента: пока страница
// не ожила (скрипты не загрузились или выключены), кнопка раскрывает блок с той же формой подтверждения (details).
// Действие и скрытые поля задаёт страница; отправка обычной формой, поэтому работает и без скриптов.
// После ответа на отправку окно закрывается само (план UX8, решение 8): страница могла остаться той же, и окно не
// должно висеть поверх итога; фокус переходит к итогу (FocusNotice), если он есть. formId: поля вне окна (флажки
// строк таблицы) ссылаются на форму атрибутом form; onOpenChange даёт странице пересчитать подписи при открытии;
// canConfirm: false убирает кнопку подтверждения, когда подтверждать нечего (ничего не выбрано). children: поля самого
// подтверждения внутри формы (причина отклонения идеи, номер идеи для объединения; HDI1, часть Г), в окне и в запасном
// блоке одинаково.

const subscribeNothing = () => () => {};

/** Закрывает окно, когда отправка формы закончилась (pending сменился с true на false). */
function CloseWhenSettled({ onSettled }: { onSettled: () => void }) {
  const { pending } = useFormStatus();
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !pending) onSettled();
    was.current = pending;
  }, [pending, onSettled]);
  return null;
}

export type ConfirmDialogLabels ={ open: string; title: string; text: string; confirm: string; cancel: string; close: string };

export function ConfirmDialog({
  action,
  fields,
  labels,
  tone = 'danger',
  triggerVariant,
  size = 'default',
  formId,
  onOpenChange,
  canConfirm = true,
  className,
  testId,
  children,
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
  /** Идентификатор формы подтверждения: поля вне окна ссылаются на неё атрибутом form. */
  formId?: string;
  /** Окно открылось или закрылось: страница пересчитывает подписи (число выбранных строк). */
  onOpenChange?: (open: boolean) => void;
  /** false: подтверждать нечего, в окне только отмена. */
  canConfirm?: boolean;
  className?: string;
  /** data-testid кнопки, открывающей подтверждение. */
  testId?: string;
  /** Поля подтверждения внутри формы, над кнопками. */
  children?: ReactNode;
}) {
  // На сервере и при оживлении страницы false (запасной вариант), после оживления true (окно).
  const enhanced = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const [open, setOpen] = useState(false);
  // Окно закрылось после ответа: итог действия на странице (FocusNotice) важнее кнопки, открывшей окно.
  const settled = useRef(false);
  const change = (next: boolean) => {
    onOpenChange?.(next);
    setOpen(next);
  };
  const trigger = triggerVariant ?? (tone === 'danger' ? 'danger' : 'secondary');
  const deferred = useDeferredDialog(() => change(true));
  const form = (cancel: ReactNode, settled?: () => void) => (
    <form id={formId} action={action} className={children ? 'flex flex-col gap-3' : 'flex flex-wrap justify-end gap-2'}>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {settled && <CloseWhenSettled onSettled={settled} />}
      {children}
      {children ? (
        <div className="flex flex-wrap justify-end gap-2">
          {cancel}
          {canConfirm && <SubmitButton variant={tone}>{labels.confirm}</SubmitButton>}
        </div>
      ) : (
        <>
          {cancel}
          {canConfirm && <SubmitButton variant={tone}>{labels.confirm}</SubmitButton>}
        </>
      )}
    </form>
  );

  if (!enhanced || deferred.failed) {
    return (
      <details className={cn('group', className)} open={deferred.failed || undefined}>
        <summary data-testid={testId} className={cn(buttonVariants({ variant: trigger, size }), 'cursor-pointer list-none self-start')}>
          {labels.open}
        </summary>
        <div role="group" aria-label={labels.title} className="mt-3 flex flex-col gap-3 rounded-card border border-border bg-card p-4">
          <p className="font-semibold">{labels.title}</p>
          <p className="text-sm text-secondary-foreground">{labels.text}</p>
          {form(null)}
        </div>
      </details>
    );
  }

  if (!deferred.dialog) {
    return (
      <Button {...deferred.trigger} variant={trigger} size={size} className={cn('self-start', className)} data-testid={testId}>
        {labels.open}
      </Button>
    );
  }
  const { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } = deferred.dialog;
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>
        <Button variant={trigger} size={size} className={cn('self-start', className)} data-testid={testId}>
          {labels.open}
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={labels.close}
        onCloseAutoFocus={(event) => {
          const notice = settled.current ? document.querySelector<HTMLElement>('[data-focus-notice]') : null;
          settled.current = false;
          if (!notice) return;
          event.preventDefault();
          notice.focus();
        }}
      >
        <DialogTitle>{labels.title}</DialogTitle>
        <DialogDescription>{labels.text}</DialogDescription>
        {form(
          <DialogClose asChild>
            <Button variant="secondary">{labels.cancel}</Button>
          </DialogClose>,
          () => {
            settled.current = true;
            change(false);
          },
        )}
      </DialogContent>
    </Dialog>
  );
}
