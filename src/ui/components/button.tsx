import type { VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';
import { buttonVariants } from './button-variants';

export { buttonVariants };

// Кнопка на основе shadcn/ui. Высота 40 px, в кабинете клиента 44 px (класс h-control).
// Размер icon: квадрат со стороной h-control для кнопки из одного значка, в кабинете клиента 44x44 px.
// Подпись кнопки: глагол, одно-два слова (правило голоса, ТЗ 8.13).
type ButtonProps = ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild = false, type, ...props }: ButtonProps) {
  const Component = asChild ? Slot.Root : 'button';
  return (
    <Component
      type={asChild ? undefined : (type ?? 'button')}
      data-variant={variant ?? 'primary'}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
