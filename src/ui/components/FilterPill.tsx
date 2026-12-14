import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';

// Пилюля фильтра списка (холст, метки М2 и БЗ2; план U2, шаги U2-11а и U2-12в; решение 0389, пункты 18 и 22): подпись
// скрыта или стоит внутри, пустое значение называет фильтр, выбранный фильтр подсвечен. Внутри обычный Select с
// классом PILL_SELECT или поле.

export const PILL = 'flex h-control-small items-center rounded-chip border text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring';
export const PILL_OFF = 'border-input bg-card text-secondary-foreground';
export const PILL_ON = 'border-transparent bg-selected text-selected-foreground';
export const PILL_SELECT = 'field-sizing-content h-full w-auto cursor-pointer border-0 bg-transparent ps-3 pe-2 text-sm font-semibold text-inherit focus-visible:border-0 focus-visible:ring-0';

export function FilterPill({ id, label, active, shownLabel = false, className, children }: { id: string; label: string; active: boolean; shownLabel?: boolean; className?: string; children: ReactNode }) {
  return (
    <span className={cn(PILL, active ? PILL_ON : PILL_OFF, className)}>
      <label htmlFor={id} className={shownLabel ? 'ps-3 text-secondary-foreground' : 'sr-only'}>
        {label}
      </label>
      {children}
    </span>
  );
}
