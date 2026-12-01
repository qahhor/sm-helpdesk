import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';

/**
 * Место строки поиска справки (веха K3, задача Б1; стык с K4). K3 поиск не строит: место пустое и разметки не даёт.
 * K4 кладёт сюда строку поиска с подсказками как children и оболочку не правит. Мест два: в шапке открытой справки
 * (ReaderShell, параметр search) и под заголовком главной справки в обеих зонах.
 */
export function SearchSlot({ children, className }: { children?: ReactNode; className?: string }) {
  if (children === undefined || children === null || children === false) return null;
  return (
    <div data-slot="kb-search" className={cn('min-w-0', className)}>
      {children}
    </div>
  );
}
