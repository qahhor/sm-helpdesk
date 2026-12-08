import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';

// Быстрые фильтры списка (план U1, решение 7; решение 0298): "Все", "Пропущенные", "Мои". Это не навигация: страница
// та же, меняется отбор строк, поэтому группа, а не nav, и выбранный фильтр отмечен aria-current="true". Ссылки
// работают без скриптов. Заменяет рамочные кнопки и вкладки-чипы как способ отбора (аудит 08.12.2026, Н-05).

export type FilterChip = { key: string; href: string; label: string; count?: number };

export function FilterChips({ label, items, current }: { label: string; items: FilterChip[]; current: string | null }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {items.map((item) => {
        const active = item.key === current;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={active ? 'true' : undefined}
            data-filter={item.key}
            className={cn(
              'inline-flex min-h-control-small items-center gap-2 rounded-chip border px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'border-primary bg-selected font-semibold text-selected-foreground' : 'border-border bg-card font-medium text-foreground hover:bg-accent',
            )}
          >
            {item.label}
            {item.count !== undefined && <span className="tabular-nums text-secondary-foreground">{item.count}</span>}
          </Link>
        );
      })}
    </div>
  );
}
