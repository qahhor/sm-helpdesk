import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/ui/cn';

/** Заготовка на месте содержимого, пока оно загружается. При настройке "меньше движения" не мигает. */
export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return <div aria-hidden className={cn('animate-pulse rounded-control bg-border motion-reduce:animate-none', className)} {...props} />;
}

/**
 * Страница загружается (ТЗ 8.5, состояние "загрузка"; решение 0306): программа экранного доступа слышит одну фразу,
 * заготовки Skeleton от неё скрыты. wide: страница во всю сетку кабинета (data-wide, решение 0302), как главная и
 * список обращений; иначе ширина чтения. Рисуется сервером, скриптов не добавляет.
 */
export function LoadingRegion({ label, wide = false, className, children }: { label: string; wide?: boolean; className?: string; children: ReactNode }) {
  return (
    <div role="status" data-loading="" {...(wide ? { 'data-wide': '' } : {})} className={cn('flex flex-col gap-6', className)}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
