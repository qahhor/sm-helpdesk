import { ReaderLink } from './ReaderLink';

export type ReaderSectionItem = { href: string; name: string; count: string };

/**
 * Разделы справки карточками: одна колонка на телефоне, две от планшета. Счётчик приходит готовой строкой и считает
 * только статьи, видимые читателю (ядро чтения): число закрытых статей он не выдаёт.
 */
export function SectionGrid({ items, testId = 'reader-sections' }: { items: ReaderSectionItem[]; testId?: string }) {
  return (
    <ul className="grid grid-cols-1 gap-3 tablet:grid-cols-2" data-testid={testId}>
      {items.map((item) => (
        <li key={item.href} className="min-w-0">
          <ReaderLink
            href={item.href}
            className="flex min-h-14 flex-col justify-center gap-0.5 rounded-card border border-border bg-card px-4 py-3 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="font-semibold text-link wrap-anywhere">{item.name}</span>
            <span className="text-sm text-secondary-foreground">{item.count}</span>
          </ReaderLink>
        </li>
      ))}
    </ul>
  );
}
