'use client';

import { type ComponentProps } from 'react';
import { useRouter } from 'next/navigation';
import { Link, useLocale } from '@/i18n/navigation';
import { localizedHref } from '@/i18n/paths';
import { usePendingSearch } from '@/ui/components/SearchField';

/** Сохранить уже введённый запрос, даже если список ещё не успел обновиться. */
export function DirectoryLink({ href, resetSearch, ...props }: ComponentProps<typeof Link> & { resetSearch?: boolean }) {
  const router = useRouter();
  const locale = useLocale();
  const takePending = usePendingSearch();
  return (
    <Link {...props} href={href} onNavigate={event => {
      const value = takePending('list-q');
      if (value === null || resetSearch) return;
      const url = new URL(localizedHref(locale, href), window.location.origin);
      if (value.trim()) url.searchParams.set('find', value.trim());
      else url.searchParams.delete('find');
      event.preventDefault();
      router.push(url.pathname + url.search);
    }} />
  );
}
