import { ChevronDown } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { type TabItem, Tabs } from './Tabs';
import { Eyebrow } from './typography';

// Раздел с подразделами (план U1, решение 1 и 7; решение 0297, пункт 1; решение 0298): подразделы слева, содержимое
// справа. Обобщение образца "Настройки" раздела 8.11 ТЗ: подразделы собраны в группы с заголовками. Ниже 1024 px
// колонка превращается в выпадающий список над содержимым; список раскрывается и без скриптов (details).
// Правило навигации U1: группа в шапке, раздел в этой колонке, объект во вкладках (Tabs).

export type SectionNavItem = { key: string; href: string; label: string };
export type SectionNavGroup = { key: string; title?: string; items: SectionNavItem[] };

/** Открытый подраздел или null (главная раздела). */
export function currentNavItem(groups: SectionNavGroup[], current: string | null): SectionNavItem | null {
  if (current === null) return null;
  for (const group of groups) for (const item of group.items) if (item.key === current) return item;
  return null;
}

// Подпункт колонки по прототипу Smartup Web (план U2, шаг U2-3б; решение 0383): строка 32 px, текущий полужирный
// с чертой в начале строки, а не только цветом.
const COLUMN_ITEM =
  'flex min-h-8 items-center rounded-e-control border-s-2 px-3 text-sm motion-safe:transition-colors hover:bg-card-soft focus-ring';

function NavList({ groups, current, idPrefix, column = false }: { groups: SectionNavGroup[]; current: string | null; idPrefix: string; column?: boolean }) {
  return (
    <div className={column ? 'flex flex-col gap-3' : 'flex flex-col gap-4'}>
      {groups.map((group) => {
        const headingId = group.title ? `${idPrefix}-${group.key}` : undefined;
        return (
          <div key={group.key} className="flex flex-col gap-1">
            {group.title &&
              (column ? (
                <p id={headingId} className="px-3 pt-1 text-label font-bold uppercase tracking-label text-muted-foreground">
                  {group.title}
                </p>
              ) : (
                <Eyebrow id={headingId} className="px-3">
                  {group.title}
                </Eyebrow>
              ))}
            <ul className={column ? 'flex flex-col gap-0.5' : 'flex flex-col gap-1'} aria-labelledby={headingId}>
              {group.items.map((item) => {
                const active = item.key === current;
                return (
                  <li key={item.key}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={
                        column
                          ? cn(COLUMN_ITEM, active ? 'border-primary bg-selected font-semibold text-selected-foreground' : 'border-transparent text-secondary-foreground')
                          : cn(
                              'flex min-h-control items-center rounded-control px-3 font-medium hover:bg-accent focus-ring',
                              active ? 'bg-selected text-selected-foreground' : 'text-foreground',
                            )
                      }
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** Подразделы строкой кнопок над содержимым (1024-1279 px в рабочем месте): вид Segmented, текущий тёмный. */
function ChipRow({ groups, current, label }: { groups: SectionNavGroup[]; current: string | null; label: string }) {
  return (
    <nav aria-label={label} data-sub-chips="" className="hidden overflow-x-auto laptop:flex desktop:hidden">
      <ul className="flex gap-1.5">
        {groups
          .flatMap((group) => group.items)
          .map((item) => (
            <li key={item.key} className="shrink-0">
              <Link
                href={item.href}
                aria-current={item.key === current ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-control-small items-center rounded-control px-3 text-sm whitespace-nowrap focus-ring',
                  item.key === current ? 'bg-foreground font-semibold text-card' : 'bg-card text-secondary-foreground ring-1 ring-input ring-inset hover:bg-card-soft',
                )}
              >
                {item.label}
              </Link>
            </li>
          ))}
      </ul>
    </nav>
  );
}

/**
 * Раздел с подразделами. chips: страница внутри оболочки рабочего места с меню группы слева (план U2, шаг U2-3б;
 * решение 0383). Тогда от 1024 до 1279 px, где меню группы свёрнуто до значков, подразделы строкой кнопок над
 * содержимым, а колонка только от 1280 px. Без chips (настройки, где меню группы нет) колонка от 1024 px.
 */
export function SectionNav({
  groups,
  current,
  label,
  menuLabel,
  chips = false,
  tabs,
  children,
}: {
  groups: SectionNavGroup[];
  /** Ключ открытого подраздела; null на главной раздела. */
  current: string | null;
  /** Подпись области навигации для программ экранного доступа. */
  label: string;
  /** Текст кнопки выпадающего списка на узком экране: какой подраздел открыт. */
  menuLabel: string;
  /** Страница в оболочке рабочего места: строка кнопок на 1024-1279 px, колонка от 1280 px. */
  chips?: boolean;
  /** Вкладки открытого подраздела над содержимым (план HDK3, часть А): одна вкладка не показывается. */
  tabs?: { label: string; items: TabItem[]; current: string };
  children: ReactNode;
}) {
  // Заголовки групп есть в обоих списках (узкий и широкий экран): у каждого свои идентификаторы.
  const id = useId();
  return (
    <div className={cn('flex flex-col gap-4', chips ? 'desktop:flex-row desktop:items-start desktop:gap-6' : 'laptop:flex-row laptop:items-start laptop:gap-6')}>
      <nav aria-label={label} className="laptop:hidden">
        <details className="group rounded-control border border-border bg-card">
          <summary className="flex min-h-control cursor-pointer list-none items-center justify-between gap-2 px-3 font-medium focus-ring">
            {menuLabel}
            <ChevronDown className="size-4 shrink-0 motion-safe:transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="border-t border-border p-2">
            <NavList groups={groups} current={current} idPrefix={`${id}-menu`} />
          </div>
        </details>
      </nav>
      {chips && <ChipRow groups={groups} current={current} label={label} />}
      <nav aria-label={label} className={cn('hidden w-section-nav shrink-0', chips ? 'desktop:block' : 'laptop:block')}>
        <NavList groups={groups} current={current} idPrefix={`${id}-column`} column />
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {tabs && <Tabs {...tabs} />}
        {children}
      </div>
    </div>
  );
}
