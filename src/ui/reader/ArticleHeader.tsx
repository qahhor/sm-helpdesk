import type { ReactNode } from 'react';

/**
 * Шапка статьи для чтения: заголовок, строка "обновлено" и версия Smartup, затем "Коротко" первым блоком (KB-61) и
 * пометки о языке (KB-64). Пометки приходят готовыми узлами: их тексты и ссылку на оригинал строит страница.
 */
export function ArticleHeader({
  title,
  meta,
  summary,
  summaryLabel,
  locale,
  notices,
}: {
  title: string;
  /** Части строки под заголовком: "Обновлено 14.11.2026", "Актуально для версии Smartup 5.12". */
  meta: string[];
  summary: string;
  summaryLabel: string;
  /** Язык показанной копии: при запасном языке отличается от языка страницы. */
  locale: string;
  notices?: ReactNode;
}) {
  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold wrap-anywhere" lang={locale}>
          {title}
        </h1>
        <p className="text-sm text-secondary-foreground">{meta.join(' · ')}</p>
      </header>
      {summary && (
        <section aria-labelledby="reader-summary" className="flex flex-col gap-1 rounded-card border border-border bg-card-soft p-4" data-testid="reader-summary">
          <h2 id="reader-summary" className="text-sm font-semibold text-secondary-foreground">
            {summaryLabel}
          </h2>
          <p className="wrap-anywhere" lang={locale}>
            {summary}
          </p>
        </section>
      )}
      {notices}
    </>
  );
}
