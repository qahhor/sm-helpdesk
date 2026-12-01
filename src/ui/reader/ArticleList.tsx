import { ReaderLink } from './ReaderLink';

export type ReaderArticleItem = { href: string; title: string; summary: string; /** Язык показанной копии, если он не язык страницы. */ lang?: string; note?: string };

/**
 * Список статей раздела и блок "Ещё в разделе": заголовок ссылкой и "коротко" под ним. Строка целиком не ниже 44 px,
 * длинный заголовок и длинное слово переносятся.
 */
export function ArticleList({ items, testId = 'reader-articles' }: { items: ReaderArticleItem[]; testId?: string }) {
  return (
    <ul className="flex flex-col divide-y divide-border rounded-card border border-border bg-card" data-testid={testId}>
      {items.map((item) => (
        <li key={item.href} className="min-w-0">
          <ReaderLink
            href={item.href}
            className="flex min-h-11 flex-col justify-center gap-0.5 px-4 py-3 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span className="font-semibold text-link wrap-anywhere" lang={item.lang}>
              {item.title}
            </span>
            {item.summary && (
              <span className="text-sm text-secondary-foreground wrap-anywhere" lang={item.lang}>
                {item.summary}
              </span>
            )}
            {item.note && <span className="text-xs text-muted-foreground">{item.note}</span>}
          </ReaderLink>
        </li>
      ))}
    </ul>
  );
}
