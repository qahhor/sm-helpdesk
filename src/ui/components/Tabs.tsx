import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';

// Вкладки объекта или страницы (план U1, решение 7; решение 0298): подчёркнутые ссылки с aria-current, работают
// без скриптов и с клавиатуры. Правило навигации U1: группа в шапке, раздел в колонке SectionNav, объект во вкладках.
// Быстрые фильтры списка не вкладки: для них FilterChips. Заменяет OrgTabs и MetricsTabs.

export type TabItem = { key: string; href: string; label: string; count?: number };

export function Tabs({ label, items, current }: { label: string; items: TabItem[]; current: string | null }) {
  // Одна вкладка ничего не переключает: полосу не показываем.
  if (items.length < 2) return null;
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto overscroll-x-contain border-b border-border">
      {items.map((item) => {
        const active = item.key === current;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            data-tab={item.key}
            className={cn(
              'inline-flex min-h-control shrink-0 items-center gap-2 border-b-2 px-3 text-sm outline-none motion-safe:transition-colors focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'border-primary bg-selected rounded-t-control font-semibold text-selected-foreground' : 'border-transparent font-medium text-secondary-foreground hover:text-foreground',
            )}
          >
            {item.label}
            {item.count !== undefined && <span className="rounded-chip bg-card-soft px-2 text-caption tabular-nums text-secondary-foreground">{item.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
