'use client';

import type { ComponentProps } from 'react';
import { useRouter } from 'next/navigation';
import { Link, useLocale } from '@/i18n/navigation';
import { localizedHref } from '@/i18n/paths';
import { usePendingSearch } from './SearchField';

/**
 * Ссылка списка с живым поиском: уже введённый, но ещё не применённый запрос уходит вместе с переходом. resetSearch:
 * ссылка сброса, запрос не переносится. fieldId и param: поле поиска и его имя в адресе.
 */
export function FilterLink({
  href,
  resetSearch,
  fieldId = 'list-q',
  param = 'find',
  ...props
}: ComponentProps<typeof Link> & { resetSearch?: boolean; fieldId?: string; param?: string }) {
  const router = useRouter();
  const locale = useLocale();
  const takePending = usePendingSearch();
  return (
    <Link
      {...props}
      href={href}
      onNavigate={(event) => {
        const value = takePending(fieldId);
        if (value === null || resetSearch) return;
        const url = new URL(localizedHref(locale, href), window.location.origin);
        if (value.trim()) url.searchParams.set(param, value.trim());
        else url.searchParams.delete(param);
        event.preventDefault();
        router.push(url.pathname + url.search);
      }}
    />
  );
}
