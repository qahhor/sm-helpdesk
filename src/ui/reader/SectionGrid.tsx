import { BookOpen, ChevronRight } from 'lucide-react';
import { ReaderLink } from './ReaderLink';

export type ReaderSectionItem = { href: string; name: string; count: string };

/**
 * Разделы справки карточками: одна колонка на телефоне, две от планшета, четыре от ноутбука (план U2, шаг U2-5а; холст,
 * метка Г2). Значок в плитке цвета выбранного: у раздела в базе нет своего значка, поэтому значок общий (решение 0385).
 * Счётчик приходит готовой строкой и считает только статьи, видимые читателю (ядро чтения): число закрытых статей он не
 * выдаёт.
 */
export function SectionGrid({ items, testId = 'reader-sections', portal = false }: { items: ReaderSectionItem[]; testId?: string; portal?: boolean }) {
  const grid = portal
    ? items.length === 1 ? 'grid grid-cols-1' : 'grid grid-cols-1 gap-3 tablet:grid-cols-2'
    : 'grid grid-cols-1 gap-3 tablet:grid-cols-2 laptop:grid-cols-4';
  return (
    <ul className={grid} data-testid={testId}>
      {items.map((item) => (
        <li key={item.href} className="min-w-0">
          <ReaderLink
            href={item.href}
            className="flex h-full min-h-16 items-center gap-3 rounded-card bg-card px-4 py-3 shadow-hairline outline-none hover:shadow-primary-ring focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span data-section-icon="" aria-hidden="true" className="inline-flex size-section-icon shrink-0 items-center justify-center rounded-control bg-selected text-primary">
              <BookOpen className="size-5" />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold text-foreground wrap-anywhere">{item.name}</span>
              <span className="text-sm text-muted-foreground">{item.count}</span>
            </span>
            {portal && <ChevronRight aria-hidden className="ms-auto size-4 shrink-0 text-link" />}
          </ReaderLink>
        </li>
      ))}
    </ul>
  );
}
