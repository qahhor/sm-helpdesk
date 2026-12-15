import { Fragment, type ReactNode } from 'react';
import { PageTitle, SectionLabel } from '@/ui/components/typography';

/**
 * Шапка статьи для чтения: заголовок, строка "обновлено" и версия Smartup, затем "Коротко" первым блоком (KB-61) и
 * пометки о языке (KB-64). Пометки приходят готовыми узлами: их тексты и ссылку на оригинал строит страница.
 */
/**
 * "Коротко" подложкой без рамки, подпись как у разделов (холст, метка С3). Один вид в открытой справке, кабинете клиента
 * и виджете (HDK1 Д2): id и testId у каждой страницы свои, на них опираются оглавление и браузерные тесты.
 */
export function ArticleSummary({ id, testId, label, summary, locale }: { id: string; testId: string; label: string; summary: string; locale: string }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1 rounded-card bg-card-soft p-4" data-testid={testId}>
      <SectionLabel id={id}>{label}</SectionLabel>
      <p className="leading-normal wrap-anywhere" lang={locale}>
        {summary}
      </p>
    </section>
  );
}

export function ArticleHeader({
  title,
  meta,
  version,
  summary,
  summaryLabel,
  locale,
  notices,
}: {
  title: string;
  /**
   * Части строки под заголовком: "Обновлено 14.11.2026", "Актуально для версии Smartup 5.12". Дату страница даёт
   * элементом <time datetime> (план IMP2, решение 13; находка P3-20): поисковик и AI читают её без разбора текста.
   */
  meta: ReactNode[];
  /** Версия Smartup меткой перед строкой (план U2, шаг U2-5в; холст, метка С2): label для программы экранного доступа. */
  version?: { label: string; text: string } | null;
  summary: string;
  summaryLabel: string;
  /** Язык показанной копии: при запасном языке отличается от языка страницы. */
  locale: string;
  notices?: ReactNode;
}) {
  return (
    <>
      <header className="flex flex-col gap-2">
        <PageTitle className="wrap-anywhere" lang={locale}>
          {title}
        </PageTitle>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-secondary-foreground">
          {version && (
            <span data-article-version="" className="inline-flex items-center rounded-chip border border-border px-2 text-xs font-semibold text-foreground"><span className="sr-only">{version.label} </span>{version.text}</span>
          )}
          <span>
            {meta.map((part, index) => (
              <Fragment key={index}>
                {index > 0 && ' · '}
                {part}
              </Fragment>
            ))}
          </span>
        </p>
      </header>
      {summary && <ArticleSummary id="reader-summary" testId="reader-summary" label={summaryLabel} summary={summary} locale={locale} />}
      {notices}
    </>
  );
}
