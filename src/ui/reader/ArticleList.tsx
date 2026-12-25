import { BookOpen, ChevronRight, FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import { SectionLabel } from '@/ui/components/typography';
import { ReaderLink } from './ReaderLink';
import { Card } from '@/ui/components/card';

export type ReaderArticleItem = {
  href: string;
  title: string;
  summary: string;
  /** Язык показанной копии, если он не язык страницы. */ lang?: string;
  note?: string;
};

/**
 * Список статей раздела и блок "Ещё в разделе": заголовок ссылкой и "коротко" под ним. Строка целиком не ниже 44 px,
 * длинный заголовок и длинное слово переносятся. Вид строки списка Smartup Web 11.11.2026 (план U2, шаг U2-1): значок
 * 32 px в плитке, две строки, стрелка справа, подсветка строки под указателем внутри карточки с полями.
 */
export function ArticleList({ items, testId = 'reader-articles', bare = false }: { items: ReaderArticleItem[]; testId?: string; /** Внутри карточки с подписью: без своей рамки. */ bare?: boolean }) {
  return (
    <ul className={bare ? 'flex flex-col' : 'flex flex-col rounded-card bg-card p-2 shadow-hairline'} data-testid={testId}>
      {items.map((item) => (
        <li key={item.href} className="min-w-0">
          <ReaderLink
            href={item.href}
            className="flex min-h-target items-center gap-3 rounded-control p-2 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span
              data-row-icon=""
              aria-hidden
              className="inline-flex size-row-icon shrink-0 items-center justify-center rounded-control bg-card-soft text-primary"
            >
              <FileText className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-semibold text-link wrap-anywhere" lang={item.lang}>
                {item.title}
              </span>
              {item.summary && (
                <span className="text-sm text-muted-foreground wrap-anywhere" lang={item.lang}>
                  {item.summary}
                </span>
              )}
              {item.note && <span className="text-xs text-muted-foreground">{item.note}</span>}
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />
          </ReaderLink>
        </li>
      ))}
    </ul>
  );
}

/** Список статей карточкой с подписью внутри ("Статьи" раздела, "Популярное"; план U2, шаги U2-5а и U2-5б). */
export function ArticleCard({ id, title, items, testId, listTestId }: { id: string; title: string; items: ReaderArticleItem[]; testId?: string; listTestId?: string }) {
  return (
    <Card asChild className="flex min-w-0 flex-col gap-1 px-2 pb-2 pt-4"><section aria-labelledby={id} data-testid={testId}>
      <SectionLabel id={id} className="px-2">
        {title}
      </SectionLabel>
      <ArticleList items={items} testId={listTestId} bare />
    </section></Card>
  );
}

/**
 * Заголовок раздела справки (план U2, шаг U2-5б; холст, метка Р1): значок 48 px в плитке, заголовок, описание раздела и
 * число статей, видимых читателю. Описания нет: только число.
 */
export function SectionHead({ title, description, count, lang }: { title: ReactNode; description?: string | null; count?: string; lang?: string }) {
  return (
    <div className="flex items-start gap-3.5">
      <span data-section-head-icon="" aria-hidden="true" className="inline-flex size-section-head-icon shrink-0 items-center justify-center rounded-card bg-selected text-primary">
        <BookOpen className="size-6" />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        {title}
        {description ? (
          <p className="text-secondary-foreground wrap-anywhere">
            <span lang={lang} data-testid="reader-section-description">
              {description}
            </span>
            {count && (
              <>
                {' '}
                <span className="text-muted-foreground">{count}</span>
              </>
            )}
          </p>
        ) : (
          count && <p className="text-muted-foreground">{count}</p>
        )}
      </div>
    </div>
  );
}

/** Похожие статьи карточками в две колонки от планшета (план U2, шаг U2-5в; холст, метка С9). */
export function ArticleTiles({ items, testId }: { items: ReaderArticleItem[]; testId?: string }) {
  return (
    <ul className="grid grid-cols-1 gap-3 tablet:grid-cols-2" data-testid={testId}>
      {items.map((item) => (
        <li key={item.href} className="min-w-0">
          <ReaderLink
            href={item.href}
            className="flex h-full flex-col gap-1 rounded-card bg-card p-4 shadow-hairline outline-none hover:shadow-primary-ring focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="font-semibold text-link wrap-anywhere" lang={item.lang}>
              {item.title}
            </span>
            {item.summary && (
              <span className="text-sm text-muted-foreground wrap-anywhere" lang={item.lang}>
                {item.summary}
              </span>
            )}
          </ReaderLink>
        </li>
      ))}
    </ul>
  );
}
