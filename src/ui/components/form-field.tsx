import { type ComponentProps, useId } from 'react';
import { cn } from '@/ui/cn';
import { Checkbox } from './checkbox';
import { Input } from './input';
import { Label } from './label';

type FormFieldProps = Omit<ComponentProps<'input'>, 'id'> & {
  /** Имя поля в отправляемых данных формы. */
  name: string;
  label: string;
  hint?: string;
  error?: string;
  /** Класс самого поля (ширина короткого числа); className относится ко всему блоку. */
  inputClassName?: string;
};

/** Подсказка и ошибка под полем и связь с ним для программ экранного доступа. */
function useNotes(hint: string | undefined, error: string | undefined, describedBy: string | undefined) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return {
    id,
    describedBy: [describedBy, hintId, errorId].filter(Boolean).join(' ') || undefined,
    notes: (
      <>
        {hint && (
          <p id={hintId} className="text-sm text-muted-foreground">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} className="text-sm text-destructive-on-bg">
            {error}
          </p>
        )}
      </>
    ),
  };
}

/**
 * Поле формы: подпись, поле ввода, подсказка и сообщение об ошибке.
 * Подсказка и ошибка связаны с полем для программ экранного доступа.
 */
export function FormField({
  name, label, hint, error, className, inputClassName, 'aria-describedby': external, 'aria-invalid': invalid, ...props
}: FormFieldProps) {
  const { id, describedBy, notes } = useNotes(hint, error, external);
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={name} className={inputClassName} aria-invalid={error ? true : invalid} aria-describedby={describedBy} {...props} />
      {notes}
    </div>
  );
}

/** Флажок формы: подпись справа от флажка, пояснение и ошибка под ним (HDC2, У5). */
export function CheckField({
  name, label, hint, error, className, inputClassName, 'aria-describedby': external, 'aria-invalid': invalid, ...props
}: Omit<FormFieldProps, 'type'>) {
  const { id, describedBy, notes } = useNotes(hint, error, external);
  return (
    <div className={cn('flex min-w-0 flex-col', className)}>
      <label htmlFor={id} className="inline-flex min-h-control items-center gap-3 self-start text-sm font-medium">
        <Checkbox id={id} name={name} className={inputClassName} aria-invalid={error ? true : invalid} aria-describedby={describedBy} {...props} />
        {label}
      </label>
      {notes}
    </div>
  );
}
