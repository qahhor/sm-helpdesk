import { ChevronRight } from 'lucide-react';
import { SectionLabel } from '@/ui/components/typography';
import { ArticleCard, type ReaderArticleItem } from './ArticleList';
import { ReaderLink } from './ReaderLink';
import { Card } from '@/ui/components/card';

// Блоки главной открытой справки по макету 18.9 (план KB1, решение 7): "Популярное" и "Что нового". Данные готовит
// страница (kb/page.tsx): популярное из app.kb_public_popular от посетителя, выпуски из publicReleases. Вид по холсту
// "Smartup Hub" (план U2, шаг U2-5а; метки Г3, Г4): карточка с подписью внутри, строки с подсветкой под указателем.

/** "Популярное": до шести статей открытой справки. Пустой список: блока нет. */
export function PopularList({ title, items }: { title: string; items: ReaderArticleItem[] }) {
  if (items.length === 0) return null;
  return <ArticleCard id="reader-popular" title={title} items={items} testId="reader-popular" listTestId="reader-popular-list" />;
}

export type WhatsNewItem = { href: string; /** "5.13" */ version: string; /** Дата выпуска на языке страницы. */ date: string; title: string; lang?: string };

/** "Что нового": последние выпуски меткой версии и датой, ссылка "Все релизы". Выпусков нет: блока нет. */
export function WhatsNew({
  title,
  releaseLabel,
  all,
  items,
}: {
  title: string;
  /** "Версия" для программы экранного доступа. */
  releaseLabel: string;
  all: { href: string; label: string };
  items: WhatsNewItem[];
}) {
  if (items.length === 0) return null;
  return (
    <Card asChild className="flex min-w-0 flex-col gap-1 px-2 pb-2 pt-4"><section aria-labelledby="reader-whats-new" data-testid="reader-whats-new">
      <SectionLabel id="reader-whats-new" className="px-2">
        {title}
      </SectionLabel>
      <ul className="flex flex-col">
        {items.map((item) => (
          <li key={item.href} className="min-w-0">
            <ReaderLink
              href={item.href}
              className="flex min-h-target flex-col justify-center gap-1 rounded-control px-2 py-2.5 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {/* Выпуск читается фразой "Версия 5.13 от 02.12.2026"; на экране метка версии и дата. */}
              <span className="sr-only">{releaseLabel.replace('{version}', item.version).replace('{date}', item.date)}</span>
              <span aria-hidden="true" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span data-release-version="" className="inline-flex items-center rounded-chip border border-border px-2 text-xs font-semibold text-foreground">{item.version}</span>
                <span>{item.date}</span>
              </span>
              {item.title && (
                <span className="font-semibold text-link wrap-anywhere" lang={item.lang}>
                  {item.title}
                </span>
              )}
            </ReaderLink>
          </li>
        ))}
      </ul>
      <ReaderLink href={all.href} className="inline-flex min-h-target items-center gap-1.5 self-start rounded-control px-2 font-semibold text-link outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {all.label}
        <ChevronRight aria-hidden className="size-4 rtl:rotate-180" />
      </ReaderLink>
    </section></Card>
  );
}
