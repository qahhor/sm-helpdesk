import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

/**
 * Флажок портала: размер и цвет одним местом (план HDC1, шаг 6; разбор hdc Д2). Подпись даёт обёртка label или
 * aria-labelledby. Пока используется экраном журнала; остальные флажки переходят на него отдельной задачей.
 */
export function Checkbox({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return <input type="checkbox" className={cn('size-5 shrink-0 accent-primary', className)} {...props} />;
}
