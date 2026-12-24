import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import type { StatusTone } from './StatusLabel';

// Карточки статусов со счётчиками над списком (образец "Список" Smartup Web 3.15, ТЗ 8.11; план U1, решение 7;
// решение 0303). Каждая карточка: число и подпись; со ссылкой она же быстрый отбор списка по этому статусу. Это не
// навигация: страница та же, меняется отбор, поэтому группа, а выбранная карточка отмечена aria-current="true", как у
// FilterChips. Тон: точка цвета метки рядом с подписью, статус называется текстом (WCAG 1.4.1).

export type StatusCounter = {
  key: string;
  label: string;
  count: number;
  /** Адрес списка с отбором по этому статусу. Без адреса карточка только показывает число. */
  href?: string;
  tone?: StatusTone;
};

const DOT: Record<StatusTone, string> = {
  gray: 'bg-label-gray-fg',
  green: 'bg-label-green-fg',
  orange: 'bg-label-orange-fg',
  purple: 'bg-label-purple-fg',
  blue: 'bg-label-blue-fg',
  teal: 'bg-label-teal-fg',
  danger: 'bg-destructive',
};

const card = 'flex min-w-0 flex-col gap-1 rounded-card tablet:min-w-32 motion-safe:transition-colors border px-3 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring';

export function StatusCounters({ label, items, current = null, compact = false }: { label: string; items: StatusCounter[]; current?: string | null; compact?: boolean }) {
  if (items.length === 0) return null;
  return (
    <div role="group" aria-label={label} className={compact ? 'flex flex-wrap gap-2' : 'grid grid-cols-2 gap-2 tablet:flex tablet:flex-wrap'} data-status-counters="">
      {items.map((item) => {
        const active = item.key === current;
        const body = (
          <>
            <span className={compact ? 'order-last rounded-chip bg-card-soft px-2 py-0.5 text-xs font-semibold tabular-nums' : 'text-figure font-semibold tabular-nums'}>{item.count}</span>
            <span className="flex items-center gap-2 text-sm wrap-anywhere text-secondary-foreground">
              {item.tone && <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-chip', DOT[item.tone])} />}
              {item.label}
            </span>
          </>
        );
        const look = active ? 'border-primary bg-selected text-selected-foreground' : 'border-border bg-card text-foreground';
        const style = cn(card, look, compact && 'min-h-control-small flex-row items-center gap-2 rounded-control px-3 py-1 tablet:min-w-0');
        return item.href ? (
          <Link key={item.key} href={item.href} aria-current={active ? 'true' : undefined} data-counter={item.key} className={cn(style, !active && 'hover:bg-accent')}>
            {body}
          </Link>
        ) : (
          <div key={item.key} data-counter={item.key} className={style}>
            {body}
          </div>
        );
      })}
    </div>
  );
}
