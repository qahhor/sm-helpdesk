import { SectionLabel } from '@/ui/components/typography';
import { ArticleList, type ReaderArticleItem } from './ArticleList';
import { ReaderLink } from './ReaderLink';

// Блоки главной открытой справки по макету 18.9 (план KB1, решение 7): "Популярное" и "Что нового". Данные готовит
// страница (kb/page.tsx): популярное из app.kb_public_popular от посетителя, выпуски из publicReleases.

/** "Популярное": до шести статей открытой справки. Пустой список: блока нет. */
export function PopularList({ title, items }: { title: string; items: ReaderArticleItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="reader-popular" className="flex min-w-0 flex-col gap-3" data-testid="reader-popular">
      <SectionLabel id="reader-popular">{title}</SectionLabel>
      <ArticleList items={items} testId="reader-popular-list" />
    </section>
  );
}

export type WhatsNewItem = { href: string; /** "Версия 5.13 от 02.12.2026" */ label: string; title: string; lang?: string };

/** "Что нового": последние выпуски и ссылка "Все релизы". Выпусков нет: блока нет. */
export function WhatsNew({ title, all, items }: { title: string; all: { href: string; label: string }; items: WhatsNewItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="reader-whats-new" className="flex min-w-0 flex-col gap-3" data-testid="reader-whats-new">
      <SectionLabel id="reader-whats-new">{title}</SectionLabel>
      <ul className="flex flex-col divide-y divide-border rounded-card border border-border bg-card">
        {items.map((item) => (
          <li key={item.href} className="min-w-0">
            <ReaderLink
              href={item.href}
              className="flex min-h-11 flex-col justify-center gap-0.5 px-4 py-3 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="font-semibold text-link wrap-anywhere">{item.label}</span>
              {item.title && (
                <span className="text-sm text-secondary-foreground wrap-anywhere" lang={item.lang}>
                  {item.title}
                </span>
              )}
            </ReaderLink>
          </li>
        ))}
      </ul>
      <ReaderLink href={all.href} className="inline-flex min-h-11 items-center self-start font-semibold text-link underline underline-offset-2">
        {all.label}
      </ReaderLink>
    </section>
  );
}
