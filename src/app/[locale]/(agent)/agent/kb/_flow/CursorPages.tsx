import { getTranslations } from 'next-intl/server';
import { Pagination } from '@/ui/components/Pagination';

// Листание списка базы знаний по курсору (план HDK3, Ж3; HDK2 У15): "В начало" и "Далее" с теми же отборами. Одна страница: ничего.
// Курсор в адресе называется after: живой поиск и формы отбора его снимают (SearchField).

export async function CursorPages({ path, params, after, next }: { path: string; params: Record<string, string | null | undefined>; after?: string; next: string | null }) {
  if (!after && !next) return null;
  const c = await getTranslations('common.pagination');
  const href = (extra: Record<string, string> = {}) => {
    const query = new URLSearchParams([...Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1])), ...Object.entries(extra)]).toString();
    return query ? `${path}?${query}` : path;
  };
  return (
    <Pagination
      label={c('label')}
      labels={{ prev: c('prev'), next: c('next'), first: c('first'), page: c.raw('page') as string }}
      {...(after ? { firstHref: href() } : {})}
      {...(next ? { nextHref: href({ after: next }) } : {})}
    />
  );
}
