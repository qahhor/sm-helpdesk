import type { ReactNode } from 'react';
import { TOC_MIN_HEADINGS, type OutlineItem } from '@/ui/doc/outline';
import { Eyebrow } from '@/ui/components/typography';

/**
 * Оглавление статьи сбоку (план IMP2, решение 7; находка P2-9 оценки 11.12.2026): заголовки h2 статьи ссылками на их
 * якоря, только от ширины ноутбука и только при трёх и более h2. Колонка прилипает к верху при прокрутке; на телефоне,
 * планшете и бумаге её нет. Серверный компонент: ссылки обычные, переход по якорю делает браузер.
 */
export function ArticleToc({ label, items, after }: { label: string; items: OutlineItem[]; /** Под оглавлением: "Создать обращение" (план U2, шаг U2-5в; холст, метка С6). */ after?: ReactNode }) {
  const headings = items.filter((item) => item.level === 2);
  if (headings.length < TOC_MIN_HEADINGS) return null;
  // "Создать обращение" стоит под оглавлением, но вне его <nav>: в оглавлении только заголовки статьи.
  return (
    <div className="hidden laptop:block print:hidden">
      <div className="sticky top-6 flex flex-col gap-2">
        <nav aria-label={label} data-testid="reader-toc" className="flex flex-col gap-2">
          <Eyebrow aria-hidden="true">{label}</Eyebrow>
          <ol className="flex flex-col gap-1 border-s border-border text-sm">
            {headings.map((item) => (
              <li key={item.id}>
                <a href={`#${item.anchor}`} className="-ms-px flex min-h-control-small items-center border-s-2 border-transparent ps-3 text-secondary-foreground wrap-anywhere outline-none hover:border-link hover:text-link focus-visible:ring-2 focus-visible:ring-ring">
                  {item.text}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        {after && <div className="pt-3">{after}</div>}
      </div>
    </div>
  );
}
