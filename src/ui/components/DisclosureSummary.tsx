import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';

/**
 * Заголовок раскрывающегося блока details (HDT2, Д4): вся строка высотой не меньше min-h-control нажимается, рамка
 * фокуса как у кнопок, значок поворачивается у открытого блока. Вид текста (ссылка, подпись поля) задаёт место через
 * className.
 */
export function DisclosureSummary({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <summary className={cn('flex min-h-control cursor-pointer list-none items-center gap-1 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden', className)}>
      <ChevronRight aria-hidden className="size-4 shrink-0 transition-transform motion-reduce:transition-none [[open]>summary>&]:rotate-90" />
      {children}
    </summary>
  );
}
