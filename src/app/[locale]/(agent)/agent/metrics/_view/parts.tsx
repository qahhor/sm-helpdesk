import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';

// Общие части подразделов "Показателей" (решение 0305): классы таблиц, пояснение раскрывающимся блоком и карточка
// числа. Пустое число ("нет данных", "0 мин") показывается обычным текстом, а не крупно (план U1, таблица "Что видно на
// стенде": крупные "0 мин" и "нет данных" выглядели как результат).

export const head = 'px-3 py-2 text-start text-xs font-medium text-secondary-foreground';
export const cell = 'px-3 py-2 align-top';
export const numeric = `${cell} tabular-nums`;

/**
 * Доля в процентах одной записью на всех подразделах (HDA2, Д4): число с одним знаком после запятой и знак процента,
 * пустое значение словом none. format: форматер чисел языка страницы.
 */
export function shareText(format: (value: number, options: { maximumFractionDigits: number }) => string, value: number | null, none: string): string {
  return value === null ? none : `${format(value, { maximumFractionDigits: 1 })}%`;
}

/**
 * Название линии по очереди обращения (l1, l2, care, sales): так разбиты нарушения сроков и "Взято в работу в срок".
 * Линии отчёта о решённых (first, second, development) имеют свои названия, metrics.lines.names.
 */
export function queueName(t: { (key: string): string; has(key: string): boolean }, queue: string | null): string {
  return queue && t.has(`ticket.lines.${queue}`) ? t(`ticket.lines.${queue}`) : (queue ?? '');
}

/** Пояснение к разделу раскрывающимся блоком (проверка интерфейса, U10): текст рядом, но страницу не удлиняет. */
export function Explain({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="text-sm text-muted-foreground" data-explain>
      <summary className="cursor-pointer font-medium text-secondary-foreground">{label}</summary>
      <p className="pt-1">{children}</p>
    </details>
  );
}

/** Карточка числа в списке определений. quiet: значения нет или оно нулевое, число обычным текстом. */
export function Stat({ id, label, value, quiet = false, children }: { id: string; label: string; value: string; quiet?: boolean; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-card border border-border bg-card p-4" data-stat={id}>
      <dt className="text-sm text-secondary-foreground">{label}</dt>
      <dd className={cn('tabular-nums', quiet ? 'text-base font-medium text-secondary-foreground' : 'text-figure font-bold')} {...(quiet ? { 'data-quiet': '' } : {})}>
        {value}
      </dd>
      {children && <dd className="text-sm text-muted-foreground">{children}</dd>}
    </div>
  );
}
