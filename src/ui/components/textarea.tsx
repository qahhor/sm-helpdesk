import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';
import { fieldClass } from './field-class';

/** Многострочное поле: те же рамка, фон и фокус, что у поля ввода. Высота растёт по содержимому. */
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(fieldClass, 'field-sizing-content min-h-32 py-2', className)}
      {...props}
    />
  );
}
