import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

/**
 * Карточка: контур внутренней тенью цвета линии, как ws-card Smartup Web 11.11.2026 (план U2, шаг U2-1): размеры как без рамки.
 * asChild отдаёт классы карточки своему тегу (section, li, a, button, pre): одна идиома карточки и для строк списка
 * и ссылок-карточек (HDK1 Д3), без рамки border border-border.
 */
export function Card({ className, asChild = false, ...props }: ComponentProps<'div'> & { asChild?: boolean }) {
  const Component = asChild ? Slot.Root : 'div';
  return <Component className={cn('rounded-card bg-card text-card-foreground shadow-hairline', className)} {...props} />;
}

export function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex flex-col gap-1 p-4', className)} {...props} />;
}

export function CardTitle({ className, ...props }: ComponentProps<'h3'>) {
  return <h3 className={cn('text-base font-semibold', className)} {...props} />;
}

export function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('p-4 pt-0', className)} {...props} />;
}
