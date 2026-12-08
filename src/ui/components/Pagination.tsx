import { ChevronLeft, ChevronRight, ChevronsLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { paginationItems } from './pagination-items';

// Постраничный вывод одной схемой (план U1, решение 7; решение 0298) вместо четырёх видов (аудит 08.12.2026, Н-07).
// Два режима: номера страниц, когда известно их число (page, pageCount, pageHref), и "дальше" по курсору, когда
// число неизвестно (firstHref, prevHref, nextHref). Обычные ссылки: работают без скриптов.

export type PaginationLabels = {
  prev: string;
  next: string;
  first: string;
  /** Подпись номера страницы для программ экранного доступа, с {page} на месте номера. */
  page: string;
};

const item =
  'inline-flex min-h-control-small min-w-control-small items-center justify-center gap-1 rounded-control border px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';
const idle = 'border-border bg-card text-foreground hover:bg-accent';

export function Pagination({
  label,
  labels,
  page,
  pageCount,
  pageHref,
  firstHref,
  prevHref,
  nextHref,
}: {
  label: string;
  labels: PaginationLabels;
  page?: number;
  pageCount?: number;
  pageHref?: (page: number) => string;
  /** Режим курсора: ссылка на первую страницу, когда открыта не первая. */
  firstHref?: string;
  prevHref?: string;
  nextHref?: string;
}) {
  const numbered = page !== undefined && pageCount !== undefined && pageHref !== undefined;
  const prev = numbered ? (page > 1 ? pageHref(page - 1) : undefined) : prevHref;
  const next = numbered ? (page < pageCount ? pageHref(page + 1) : undefined) : nextHref;
  const first = numbered ? undefined : firstHref;
  if (!prev && !next && !first) return null;
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap items-center gap-1">
        {first && (
          <li>
            <Link href={first} className={cn(item, idle)}>
              <ChevronsLeft className="size-4 rtl:rotate-180" aria-hidden />
              {labels.first}
            </Link>
          </li>
        )}
        {prev && (
          <li>
            <Link href={prev} rel="prev" className={cn(item, idle)}>
              <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
              {labels.prev}
            </Link>
          </li>
        )}
        {numbered &&
          paginationItems(page, pageCount).map((value, index) =>
            value === 'gap' ? (
              <li key={`gap-${index}`} aria-hidden="true" className="px-1 text-muted-foreground">
                …
              </li>
            ) : (
              <li key={value}>
                {value === page ? (
                  <span aria-current="page" className={cn(item, 'border-primary bg-selected font-semibold text-selected-foreground')}>
                    {value}
                  </span>
                ) : (
                  <Link href={pageHref(value)} aria-label={labels.page.replace('{page}', String(value))} className={cn(item, idle, 'tabular-nums')}>
                    {value}
                  </Link>
                )}
              </li>
            ),
          )}
        {next && (
          <li>
            <Link href={next} rel="next" className={cn(item, idle)}>
              {labels.next}
              <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
            </Link>
          </li>
        )}
      </ul>
    </nav>
  );
}
