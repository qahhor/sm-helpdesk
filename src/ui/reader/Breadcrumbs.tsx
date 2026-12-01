import { ChevronRight } from 'lucide-react';
import { ReaderLink } from './ReaderLink';

export type ReaderCrumbItem = { label: string; href?: string };

/**
 * Хлебные крошки справки: от главной к разделу. Звено без адреса это текст (пространство, текущая страница).
 * Ссылка не ниже 44 px: путь нажимают пальцем (ТЗ 8.1). Длинное название переносится, строка не выходит за экран.
 */
export function Breadcrumbs({ label, items }: { label: string; items: ReaderCrumbItem[] }) {
  return (
    <nav aria-label={label} data-testid="reader-breadcrumbs">
      <ol className="flex flex-wrap items-center gap-x-1 text-sm text-secondary-foreground">
        {items.map((item, index) => (
          <li key={`${index}-${item.label}`} className="inline-flex min-w-0 items-center gap-1">
            {index > 0 && <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />}
            {item.href ? (
              <ReaderLink href={item.href} className="inline-flex min-h-11 min-w-0 items-center rounded-control text-link underline-offset-2 outline-none wrap-anywhere hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                {item.label}
              </ReaderLink>
            ) : (
              <span className="inline-flex min-h-11 min-w-0 items-center wrap-anywhere">{item.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
