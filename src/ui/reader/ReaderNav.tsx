import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { ReaderLink } from './ReaderLink';

// Дерево справки рядом со статьёй и разделом (план HDK3, Е1): разделы базы, у открытого раздела его статьи. Собирает
// сервер из копий, видимых читателю, скрипт не нужен. От ширины рабочего стола дерево стоит слева, уже раскрывается
// над текстом: там рядом уже стоит оглавление.

export type NavSection = { number: number; slug: string; name: string; children: NavSection[] };
export type NavArticle = { number: number; slug: string; title: string; locale: string };
export type NavTree = { sections: NavSection[]; /** Номера разделов от верхнего к открытому. */ path: number[]; articles: NavArticle[] };

const ITEM = 'flex min-h-target items-center rounded-e-control border-s-2 py-1 pe-2 text-sm outline-none wrap-anywhere motion-safe:transition-colors hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring';
const INDENT = ['ps-3', 'ps-6', 'ps-9', 'ps-12'] as const;
type Hrefs = { section(number: number, slug: string): string; article(number: number, slug: string): string };

export function ReaderNavList({ tree, current, locale, hrefs }: { tree: NavTree; /** Номер открытой статьи; на странице раздела нет. */ current?: number; locale: string; hrefs: Hrefs }) {
  const link = (depth: number, active: boolean, here: boolean) =>
    cn(ITEM, INDENT[Math.min(depth, INDENT.length - 1)], here ? 'border-primary bg-selected font-semibold text-selected-foreground' : cn('border-transparent', active ? 'font-semibold text-foreground' : 'text-secondary-foreground'));
  const list = (sections: readonly NavSection[], depth: number): ReactNode => (
    <ul className="flex flex-col gap-0.5">
      {sections.map((section) => {
        const active = tree.path.includes(section.number);
        const open = tree.path.at(-1) === section.number;
        const here = open && current === undefined;
        return (
          <li key={section.number}>
            <ReaderLink href={hrefs.section(section.number, section.slug)} aria-current={here ? 'page' : undefined} className={link(depth, active, here)}>{section.name}</ReaderLink>
            {active && section.children.length > 0 && list(section.children, depth + 1)}
            {open && tree.articles.length > 0 && (
              <ul className="flex flex-col gap-0.5">
                {tree.articles.map((article) => (
                  <li key={article.number}>
                    <ReaderLink href={hrefs.article(article.number, article.slug)} aria-current={article.number === current ? 'page' : undefined} className={link(depth + 1, false, article.number === current)}>
                      <span lang={article.locale === locale ? undefined : article.locale}>{article.title}</span>
                    </ReaderLink>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
  return <div data-testid="reader-tree">{list(tree.sections, 0)}</div>;
}

/** Страница справки с деревом. nav нет: содержимое без обёртки. */
export function ReaderNavLayout({ nav, label, children }: { nav: ReactNode; label: string; children: ReactNode }) {
  if (!nav) return children;
  return (
    // На бумаге дерева нет, и колонки под него тоже: иначе статья сжималась бы в его ширину.
    <div className="flex min-w-0 flex-col gap-4 not-print:desktop:grid desktop:grid-cols-[var(--container-section-nav)_minmax(0,1fr)] desktop:items-start desktop:gap-6" data-reader-wide="">
      <nav aria-label={label} className="print:hidden desktop:hidden">
        <details className="group rounded-control border border-border bg-card">
          <summary className="flex min-h-target cursor-pointer list-none items-center justify-between gap-2 px-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            {label}
            <ChevronDown className="size-4 shrink-0 motion-safe:transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="border-t border-border p-2">{nav}</div>
        </details>
      </nav>
      <nav aria-label={label} className="hidden not-print:desktop:block">{nav}</nav>
      <div className="flex min-w-0 flex-col gap-6">{children}</div>
    </div>
  );
}
