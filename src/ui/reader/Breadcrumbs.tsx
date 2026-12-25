import { House } from 'lucide-react';
import { cn } from '@/ui/cn';
import { ReaderLink } from './ReaderLink';

export type ReaderCrumbItem = { label: string; href?: string };

const LINK = 'inline-flex min-h-target min-w-0 items-center rounded-control text-link underline-offset-2 outline-none wrap-anywhere hover:underline focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Хлебные крошки справки: от главной к разделу. Звено без адреса это текст (пространство, текущая страница).
 * Ссылка не ниже 44 px: путь нажимают пальцем (ТЗ 8.1). Длинное название переносится, строка не выходит за экран.
 *
 * Вид по холсту (план U2, шаг U2-5б): главная значком дома (название для программы экранного доступа), разделитель "/",
 * текущее звено жирным цветом текста.
 *
 * На телефоне путь длиннее двух звеньев сворачивается (план IMP2, решение 13; находка P3-22): видны "..." ссылкой на
 * главную (с её названием для экранного доступа) и два последних звена. С планшета путь виден целиком.
 */
export function Breadcrumbs({ label, items }: { label: string; items: ReaderCrumbItem[] }) {
  const collapse = items.length > 2;
  const first = items[0];
  return (
    <nav aria-label={label} data-testid="reader-breadcrumbs">
      <ol className="flex flex-wrap items-center gap-x-1 text-sm text-secondary-foreground">
        {collapse && first && (
          <li className="inline-flex items-center tablet:hidden" data-crumb-more="">
            {first.href ? (
              <ReaderLink href={first.href} className={cn(LINK, 'min-w-target justify-center')}>
                <span aria-hidden="true">…</span>
                <span className="sr-only">{first.label}</span>
              </ReaderLink>
            ) : (
              <span aria-hidden="true">…</span>
            )}
          </li>
        )}
        {items.map((item, index) => (
          <li key={`${index}-${item.label}`} className={cn('inline-flex min-w-0 items-center gap-1', collapse && index < items.length - 2 && 'max-tablet:hidden')}>
            {index > 0 && (
              <span aria-hidden="true" className="px-1 text-muted-foreground">
                /
              </span>
            )}
            {index === 0 && item.href ? (
              <ReaderLink href={item.href} className={cn(LINK, 'min-w-target justify-center text-secondary-foreground hover:text-link')} data-crumb-home="">
                <House className="size-5" aria-hidden />
                <span className="sr-only">{item.label}</span>
              </ReaderLink>
            ) : item.href ? (
              <ReaderLink href={item.href} className={LINK}>
                {item.label}
              </ReaderLink>
            ) : (
              <span
                aria-current={index === items.length - 1 ? 'page' : undefined}
                className={cn('inline-flex min-h-target min-w-0 items-center wrap-anywhere', index === items.length - 1 && 'font-semibold text-foreground')}
              >
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
