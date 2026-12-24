import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';
import { fieldClass } from './field-class';

/** Поле ввода: высота 46 px, как поле с подписью в Smartup Web. */
export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-live-search={type === 'search' && props.name === 'q' && props.id && props.value === undefined ? '' : undefined}
      className={cn(fieldClass, 'h-field', className)}
      {...props}
    />
  );
}
