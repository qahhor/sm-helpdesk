'use client';

import { useSearchParams } from 'next/navigation';
import { LOCALES, type Locale } from '@/i18n/locales';
import { usePathname } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { readerPathInLocale } from './paths';
import { useSiteAddress, useSitePath } from './SiteAddress';

/**
 * Выбор языка открытой справки: три обычные ссылки на ту же страницу с другим языком в адресе (решение 14 плана K3).
 * Серверного действия и кук нет: открытая страница одинакова для всех и лежит в кеше, язык задаёт только адрес.
 */
export function LanguageLinks({
  locale,
  names,
  label,
  className,
  vertical = false,
}: {
  locale: Locale;
  names: Record<Locale, string>;
  label: string;
  className?: string;
  /** Меню языка в шапке телефона (план IMP2, решение 13): ссылки столбцом, с полным названием языка. */
  vertical?: boolean;
}) {
  const path = usePathname();
  const search = useSearchParams();
  const site = useSiteAddress();
  const short = useSitePath();
  const page = !site || path.startsWith('/releases') || path.startsWith('/legal') ? path : `/kb${path === '/' ? '' : path}`;
  return (
    <nav aria-label={label} data-testid="reader-languages" className={className}>
      <ul className={vertical ? 'flex flex-col' : 'flex items-center'}>
        {LOCALES.map((code) => (
          <li key={code}>
            <a
              href={short(readerPathInLocale(code, page, search))}
              hrefLang={code}
              lang={code}
              aria-current={code === locale ? 'true' : undefined}
              className={cn(
                'inline-flex min-h-target min-w-target items-center rounded-control px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
                vertical ? 'w-full justify-start gap-2' : 'justify-center uppercase',
                code === locale ? 'font-bold underline underline-offset-4' : 'font-medium hover:underline',
              )}
            >
              <span aria-hidden="true" className={vertical ? 'uppercase' : undefined}>
                {code}
              </span>
              {vertical ? <span>{names[code]}</span> : <span className="sr-only">{names[code]}</span>}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
