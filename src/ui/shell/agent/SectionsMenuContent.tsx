'use client';

import { ChevronDown, Menu } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from '@/i18n/navigation';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu';
import { SECTIONS_TRIGGER } from '@/ui/menu-trigger';
import { ALL_SECTIONS, type NavGroupView, SECTIONS_KEY, type SectionsMenuContentProps } from './SectionsMenu';

function Items({ group, emptyLabel }: { group: NavGroupView; emptyLabel: string }) {
  if (group.items.length === 0) return <DropdownMenuItem disabled>{emptyLabel}</DropdownMenuItem>;
  return group.items.map((item) => (
    <DropdownMenuItem key={item.key} asChild>
      <Link href={item.href}>{item.label}</Link>
    </DropdownMenuItem>
  ));
}

/**
 * Сами меню разделов (Radix). Подгружаются при первом обращении к кнопке (SectionsMenu); меню нажатой кнопки сразу
 * открыто: opened несёт ключ группы или ALL_SECTIONS для свёрнутой кнопки "Разделы".
 */
export default function SectionsMenuContent({ groups, sectionsLabel, emptyLabel, opened, focusFirst }: SectionsMenuContentProps) {
  // Меню, открытое при появлении (defaultOpen), ставит фокус на свой контейнер: признак "клавиатура" Radix видит только
  // нажатия после монтирования. Открытое с клавиатуры меню ведёт себя как обычное: фокус на первом пункте (проверка
  // W15, M2). Содержимое рисуется порталом, поэтому пункт ищется после кадра.
  useEffect(() => {
    if (!focusFirst || opened === null) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => document.querySelector<HTMLElement>('[role="menu"][data-state="open"] [role="menuitem"]:not([data-disabled])')?.focus());
    });
    return () => cancelAnimationFrame(frame);
  }, [focusFirst, opened]);
  return (
    <>
      <div className="hidden items-center gap-1 nav-full:flex">
        {groups.map((group) => (
          <DropdownMenu key={group.key} defaultOpen={opened === group.key}>
            <DropdownMenuTrigger className={SECTIONS_TRIGGER} {...{ [SECTIONS_KEY]: group.key }}>
              {group.label}
              <ChevronDown className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" aria-label={group.label}>
              <Items group={group} emptyLabel={emptyLabel} />
            </DropdownMenuContent>
          </DropdownMenu>
        ))}
      </div>
      <div className="nav-full:hidden">
        <DropdownMenu defaultOpen={opened === ALL_SECTIONS}>
          <DropdownMenuTrigger className={SECTIONS_TRIGGER} {...{ [SECTIONS_KEY]: ALL_SECTIONS }}>
            <Menu className="size-5" aria-hidden />
            <span className="max-tablet:sr-only">{sectionsLabel}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" aria-label={sectionsLabel}>
            {groups.map((group) => (
              <DropdownMenuGroup key={group.key}>
                <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                <Items group={group} emptyLabel={emptyLabel} />
              </DropdownMenuGroup>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
