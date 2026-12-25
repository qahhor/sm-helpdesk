import type { ReactNode } from 'react';
import type { StaffKbTree } from '@/modules/hdk/api/staff-reader';
import { cn } from '@/ui/cn';
import { ReaderLink } from '@/ui/reader/ReaderLink';

// Дерево базы знаний для чтения (план HDK3, Б1): база, её разделы, у открытой ветки вложенные разделы и статьи.
// Раскрыта только ветка открытой страницы: дерево собирает сервер, скрипт не нужен, переход по ссылке раскрывает
// следующую ветку. Адреса приходят готовыми (urls.ts).

/** Где стоит читатель: база, путь разделов от верхнего к открытому (номера) и номер статьи. */
export type KbPlace = { space?: string; sections?: readonly number[]; article?: number };

export type KbTreeHrefs = { space(code: string): string; section(number: number, slug: string): string; article(number: number, slug: string): string };

const ITEM = 'flex min-h-8 items-center gap-2 rounded-e-control border-s-2 py-1 pe-2 text-sm outline-none wrap-anywhere motion-safe:transition-colors hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring';
/** Отступ уровня: база, разделы трёх уровней, статьи под самым глубоким. */
const INDENT = ['ps-3', 'ps-5', 'ps-7', 'ps-9', 'ps-11'] as const;

function Item({ href, depth, current, active, children, count, lang }: { href: string; depth: number; current: boolean; active?: boolean; children: ReactNode; count?: number; lang?: string }) {
  return (
    <ReaderLink
      href={href}
      aria-current={current ? 'page' : undefined}
      className={cn(ITEM, INDENT[Math.min(depth, INDENT.length - 1)], current ? 'border-primary bg-selected font-semibold text-selected-foreground' : cn('border-transparent text-secondary-foreground', active && 'font-semibold text-foreground'))}
    >
      <span className="min-w-0 flex-1" lang={lang}>{children}</span>
      {count !== undefined && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>}
    </ReaderLink>
  );
}

export function KbTree({ tree, place, hrefs, locale }: { tree: StaffKbTree; place: KbPlace; hrefs: KbTreeHrefs; locale: string }) {
  const path = place.sections ?? [];
  const articles = (depth: number) =>
    tree.open.map((card) => (
      <li key={`a${card.number}`}>
        <Item href={hrefs.article(card.number, card.slug)} depth={depth} current={place.article === card.number} {...(card.locale !== locale ? { lang: card.locale } : {})}>{card.title}</Item>
      </li>
    ));
  const sections = (items: StaffKbTree['spaces'][number]['sections'], depth: number): ReactNode =>
    items.map((section) => {
      const active = path.includes(section.number);
      const open = path.at(-1) === section.number;
      return (
        <li key={section.number} data-section={section.number}>
          <Item href={hrefs.section(section.number, section.slug)} depth={depth} current={open && place.article === undefined} active={active} count={section.articleCount}>{section.name}</Item>
          {active && (section.children.length > 0 || open) && (
            <ul className="flex flex-col gap-0.5">
              {sections(section.children, depth + 1)}
              {open && articles(depth + 1)}
            </ul>
          )}
        </li>
      );
    });
  return (
    <ul className="flex flex-col gap-2" data-testid="kb-tree">
      {tree.spaces.map((space) => {
        const here = place.space === space.code;
        return (
          <li key={space.code} data-space={space.code}>
            <Item href={hrefs.space(space.code)} depth={0} current={here && path.length === 0 && place.article === undefined} active count={space.articleCount}>{space.name}</Item>
            <ul className="flex flex-col gap-0.5">
              {sections(space.sections, 1)}
              {here && path.length === 0 && articles(1)}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
