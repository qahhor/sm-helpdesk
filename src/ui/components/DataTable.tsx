import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';

// Таблица по образцу "Список" Smartup Web (ТЗ 8.11, снимок 3.15; план U1, решение 7; решение 0298): шапка на
// светлой подложке, сортировка ссылкой в заголовке с aria-sort, строка высотой 48 px, наведение и выбранная строка.
// TableFrame даёт рамку карточки и горизонтальную прокрутку: широкая таблица прокручивается внутри, а не страница.
// Набор заменяет ручные <table className="w-full text-sm"> по шагам U1-4 и далее.

/**
 * Рамка таблицы с прокруткой. Область прокрутки доступна с клавиатуры, поэтому у неё есть подпись. footer: подвал
 * списка (TableFooter, план U2, шаг U2-12а): стоит в той же рамке под таблицей и не прокручивается вместе с ней.
 */
export function TableFrame({ label, className, footer, children }: { label: string; className?: string; footer?: ReactNode; children: ReactNode }) {
  // Прокручиваемая область получает фокус, чтобы её можно было листать клавишами (WCAG 2.1.1). relative: скрытые
  // подписи (sr-only, absolute) остаются внутри прокрутки и не раздвигают страницу (план TQ1, задача Г; решение 0390).
  const scroll = 'relative min-w-0 overflow-x-auto focus-ring';
  if (!footer) {
    return (
      <div role="region" aria-label={label} tabIndex={0} data-table-frame="" className={cn(scroll, 'rounded-card border border-border bg-card', className)}>
        {children}
      </div>
    );
  }
  return (
    <div data-table-frame="" className={cn('min-w-0 overflow-hidden rounded-card border border-border bg-card', className)}>
      <div role="region" aria-label={label} tabIndex={0} className={scroll}>
        {children}
      </div>
      {footer}
    </div>
  );
}

export function Table({ className, ...props }: ComponentProps<'table'>) {
  return <table className={cn('w-full border-collapse text-sm', className)} {...props} />;
}

/** Шапка таблицы на светлой подложке. */
export function THead({ className, ...props }: ComponentProps<'thead'>) {
  return <thead className={cn('border-b border-border bg-card-soft', className)} {...props} />;
}

export type ThSort = { href: string; direction: 'asc' | 'desc' | null };

/**
 * Заголовок колонки. sort: адрес, по которому таблица сортируется по этой колонке, и текущее направление
 * (null: таблица сортирована по другой колонке). Без sort колонка не сортируется и aria-sort не ставится.
 */
export function Th({ sort, numeric, className, children, ...props }: ComponentProps<'th'> & { sort?: ThSort; numeric?: boolean }) {
  const base = 'h-row px-3 text-start align-middle text-caption font-semibold whitespace-nowrap text-secondary-foreground aria-[sort=ascending]:text-link aria-[sort=descending]:text-link';
  if (!sort) {
    return (
      <th scope="col" className={cn(base, numeric && 'text-end', className)} {...props}>
        {children}
      </th>
    );
  }
  const Icon = sort.direction === 'asc' ? ArrowUp : sort.direction === 'desc' ? ArrowDown : ArrowUpDown;
  return (
    <th scope="col" aria-sort={sort.direction === 'asc' ? 'ascending' : sort.direction === 'desc' ? 'descending' : 'none'} className={cn(base, numeric && 'text-end', className)} {...props}>
      <Link href={sort.href} className="inline-flex min-h-control-small items-center gap-1 rounded-control hover:text-foreground focus-ring">
        {children}
        <Icon className={cn('size-4 shrink-0', sort.direction ? 'text-foreground' : 'text-muted-foreground')} aria-hidden />
      </Link>
    </th>
  );
}

/** Заголовок строки: первая ячейка, которая называет запись (показатель, сотрудник, очередь). Вид как у Td. */
export function RowTh({ className, ...props }: ComponentProps<'th'>) {
  return <th scope="row" className={cn('h-row px-3 py-2 text-start align-middle font-medium', className)} {...props} />;
}

/** Строка: подсветка при наведении; selected отмечает открытую в предпросмотре или выбранную строку. */
export function Tr({ selected = false, className, ...props }: ComponentProps<'tr'> & { selected?: boolean }) {
  return (
    <tr
      data-selected={selected ? '' : undefined}
      className={cn('border-b border-border last:border-0', selected ? 'bg-selected text-selected-foreground' : 'motion-safe:transition-colors hover:bg-accent focus-within:bg-accent', className)}
      {...props}
    />
  );
}

export function Td({ numeric, className, ...props }: ComponentProps<'td'> & { numeric?: boolean }) {
  return <td className={cn('h-row px-3 py-2 align-middle', numeric && 'text-end tabular-nums', className)} {...props} />;
}
