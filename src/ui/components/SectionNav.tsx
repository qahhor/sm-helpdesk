import { ChevronDown } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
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

function NavList({ groups, current, idPrefix }: { groups: SectionNavGroup[]; current: string | null; idPrefix: string }) {
  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => {
        const headingId = group.title ? `${idPrefix}-${group.key}` : undefined;
        return (
          <div key={group.key} className="flex flex-col gap-1">
            {group.title && (
              <Eyebrow id={headingId} className="px-3">
                {group.title}
              </Eyebrow>
            )}
            <ul className="flex flex-col gap-1" aria-labelledby={headingId}>
              {group.items.map((item) => {
                const active = item.key === current;
                return (
                  <li key={item.key}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex min-h-control items-center rounded-control px-3 font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                        active ? 'bg-selected text-selected-foreground' : 'text-foreground',
                      )}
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

export function SectionNav({
  groups,
  current,
  label,
  menuLabel,
  children,
}: {
  groups: SectionNavGroup[];
  /** Ключ открытого подраздела; null на главной раздела. */
  current: string | null;
  /** Подпись области навигации для программ экранного доступа. */
  label: string;
  /** Текст кнопки выпадающего списка на узком экране: какой подраздел открыт. */
  menuLabel: string;
  children: ReactNode;
}) {
  // Заголовки групп есть в обоих списках (узкий и широкий экран): у каждого свои идентификаторы.
  const id = useId();
  return (
    <div className="flex flex-col gap-4 laptop:flex-row laptop:items-start laptop:gap-6">
      <nav aria-label={label} className="laptop:hidden">
        <details className="group rounded-control border border-border bg-card">
          <summary className="flex min-h-control cursor-pointer list-none items-center justify-between gap-2 px-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {menuLabel}
            <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="border-t border-border p-2">
            <NavList groups={groups} current={current} idPrefix={`${id}-menu`} />
          </div>
        </details>
      </nav>
      <nav aria-label={label} className="hidden w-section-nav shrink-0 laptop:block">
        <NavList groups={groups} current={current} idPrefix={`${id}-column`} />
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-4">{children}</div>
    </div>
  );
}
