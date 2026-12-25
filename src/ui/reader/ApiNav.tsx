import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { ReaderLink } from './ReaderLink';

// Дерево базы "Документация API" (план HDK3, В3): обзор и статьи, затем группы и методы с пометкой GET или POST.
// Собирает сервер из копий, видимых читателю; скрипт не нужен. От ширины ноутбука дерево стоит слева, на телефоне
// раскрывается над текстом. Раскрыта группа открытой страницы.

export type ApiNavItem = { number: number; slug: string; title: string; locale: string; operation: string | null };
export type ApiTree = { articles: ApiNavItem[]; sections: { number: number; name: string; articles: ApiNavItem[] }[] };

/** Цвет пометки говорит о действии метода; смысл несёт текст, а не цвет. */
const VERB: Record<string, string> = {
  GET: 'text-label-green-fg', POST: 'text-label-blue-fg', PUT: 'text-label-orange-fg', PATCH: 'text-label-orange-fg', DELETE: 'text-destructive-on-bg',
};

/** Пометка метода: GET, POST. У статьи без метода её нет. */
export function ApiVerb({ operation }: { operation: string | null }) {
  const verb = operation?.split(' ', 1)[0];
  if (!verb) return null;
  return <span data-verb={verb} className={cn('shrink-0 font-mono text-xs font-semibold', VERB[verb] ?? 'text-muted-foreground')}>{verb}</span>;
}

const ITEM = 'flex min-h-target items-center gap-2 rounded-e-control border-s-2 py-1 pe-2 ps-3 text-sm outline-none wrap-anywhere motion-safe:transition-colors hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring';

export function ApiNavList({ tree, current, locale, hrefOf, openAll = false }: { tree: ApiTree; current?: number; locale: string; hrefOf: (item: ApiNavItem) => string; openAll?: boolean }) {
  const list = (items: ApiNavItem[]) => (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => (
        <li key={item.number}>
          <ReaderLink
            href={hrefOf(item)}
            aria-current={item.number === current ? 'page' : undefined}
            className={cn(ITEM, item.number === current ? 'border-primary bg-selected font-semibold text-selected-foreground' : 'border-transparent text-secondary-foreground')}
          >
            <ApiVerb operation={item.operation} />
            <span className="min-w-0" lang={item.locale === locale ? undefined : item.locale}>{item.title}</span>
          </ReaderLink>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="flex flex-col gap-2" data-testid="api-tree">
      {tree.articles.length > 0 && list(tree.articles)}
      {tree.sections.map((section) => (
        <details key={section.number} className="group/api" open={openAll || section.articles.some((item) => item.number === current) || tree.sections.length === 1}>
          <summary className="flex min-h-target cursor-pointer list-none items-center justify-between gap-2 rounded-control px-3 text-sm font-semibold outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 wrap-anywhere">{section.name}</span>
            <ChevronDown className="size-4 shrink-0 motion-safe:transition-transform group-open/api:rotate-180" aria-hidden />
          </summary>
          {list(section.articles)}
        </details>
      ))}
    </div>
  );
}

/** Страница базы документации: дерево слева и текст. tree нет: текст без обёртки. */
export function ApiLayout({ tree, current, locale, label, hrefOf, children }: { tree: ApiTree | null; current: number; locale: string; label: string; hrefOf: (item: ApiNavItem) => string; children: ReactNode }) {
  if (!tree) return children;
  const list = <ApiNavList tree={tree} current={current} locale={locale} hrefOf={hrefOf} />;
  return (
    <div data-reader-wide="" className="flex min-w-0 flex-col gap-4 not-print:laptop:grid laptop:grid-cols-[var(--container-section-nav)_minmax(0,1fr)] laptop:items-start laptop:gap-8">
      <nav aria-label={label} className="print:hidden laptop:hidden">
        <details className="group rounded-control border border-border bg-card">
          <summary className="flex min-h-target cursor-pointer list-none items-center justify-between gap-2 px-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            {label}
            <ChevronDown className="size-4 shrink-0 motion-safe:transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="border-t border-border p-2">{list}</div>
        </details>
      </nav>
      <nav aria-label={label} className="hidden not-print:laptop:block">{list}</nav>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
