'use client';

import { useSearchParams } from 'next/navigation';
import { LOCALES, type Locale } from '@/i18n/locales';
import { usePathname } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { readerPathInLocale } from './paths';

/**
 * Выбор языка открытой справки: три обычные ссылки на ту же страницу с другим языком в адресе (решение 14 плана K3).
 * Серверного действия и кук нет: открытая страница одинакова для всех и лежит в кеше, язык задаёт только адрес.
 */
export function LanguageLinks({ locale, names, label, className }: { locale: Locale; names: Record<Locale, string>; label: string; className?: string }) {
  const path = usePathname();
  const search = useSearchParams();
  return (
    <nav aria-label={label} data-testid="reader-languages" className={className}>
      <ul className="flex items-center">
        {LOCALES.map((code) => (
          <li key={code}>
            <a
              href={readerPathInLocale(code, path, search)}
              hrefLang={code}
              lang={code}
              aria-current={code === locale ? 'true' : undefined}
              className={cn(
                'inline-flex min-h-11 min-w-11 items-center justify-center rounded-control px-2 text-sm uppercase outline-none focus-visible:ring-2 focus-visible:ring-ring',
                code === locale ? 'font-bold underline underline-offset-4' : 'font-medium hover:underline',
              )}
            >
              <span aria-hidden="true">{code}</span>
              <span className="sr-only">{names[code]}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
