import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';

// Сведения парами "название: значение" (план U1, решение 7; решение 0298): клиент, сроки, работа в боковой панели
// обращения, карточки организации и звонка. Список определений: программа экранного доступа читает пары вместе.
// layout="inline": название слева, значение справа (широкая колонка); "stacked": название над значением (узкая).
// Пустое значение (null, undefined, '') не показывается: строки "нет данных" не нужны.

export type InfoItem = { label: string; value: ReactNode };

export function InfoList({ items, layout = 'inline', className }: { items: InfoItem[]; layout?: 'inline' | 'stacked'; className?: string }) {
  const shown = items.filter((item) => item.value !== null && item.value !== undefined && item.value !== '');
  if (shown.length === 0) return null;
  return (
    <dl className={cn(layout === 'inline' ? 'grid grid-cols-[minmax(0,auto)_1fr] gap-x-4 gap-y-2' : 'flex flex-col gap-3', 'text-sm', className)}>
      {shown.map((item) =>
        layout === 'inline' ? (
          <div key={item.label} className="contents">
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className="min-w-0 break-words">{item.value}</dd>
          </div>
        ) : (
          <div key={item.label} className="flex flex-col gap-0.5">
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd className="min-w-0 break-words">{item.value}</dd>
          </div>
        ),
      )}
    </dl>
  );
}
