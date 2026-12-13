'use client';

import { Menu, Search, Settings } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from '@/i18n/navigation';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu';
import { runHotkey } from '@/ui/hotkeys/bus';
import { SECTIONS_TRIGGER } from '@/ui/header-triggers';
import { ALL_SECTIONS, type NavLinkView, SECTIONS_KEY, type SectionsMenuContentProps } from './SectionsMenu';

// Текущий раздел отмечен aria-current="page", жирным начертанием и полосой в начале строки, а не только цветом.
const LIST_ITEM = 'border-s-2 border-transparent aria-[current=page]:border-primary aria-[current=page]:font-semibold';

function NavLink({ item, current, className }: { item: NavLinkView; current: boolean; className: string }) {
  return (
    <DropdownMenuItem asChild className={className}>
      <Link href={item.href} aria-current={current ? 'page' : undefined}>
        {item.label}
      </Link>
    </DropdownMenuItem>
  );
}

/**
 * Само меню "Разделы" (Radix). Подгружается при первом обращении к кнопке (SectionsMenu); нажатое меню сразу открыто
 * (opened равен ALL_SECTIONS). Клавиатура от Radix: Enter, пробел и стрелка вниз открывают, стрелки ходят по пунктам,
 * Escape закрывает и возвращает фокус на кнопку.
 */
export default function SectionsMenuContent({ groups, sectionsLabel, extras, current, opened, focusFirst }: SectionsMenuContentProps) {
  // Палитра открывается после закрытия меню, когда Radix вернул фокус на кнопку "Разделы": закрытая палитра вернёт его туда же.
  const paletteAfterClose = useRef(false);
  // Меню, открытое при появлении (defaultOpen), ставит фокус на свой контейнер: признак "клавиатура" Radix видит только
  // нажатия после монтирования. Открытое с клавиатуры меню ведёт себя как обычное: фокус на первом пункте (проверка
  // W15, M2). Содержимое рисуется порталом, поэтому пункт ищется после кадра.
  useEffect(() => {
    if (!focusFirst || opened === null) return;
    const first = () =>
      [...document.querySelectorAll<HTMLElement>('[role="menu"][data-state="open"] [role="menuitem"]:not([data-disabled])')].find((node) => node.offsetParent !== null)?.focus();
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(first);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusFirst, opened]);
  return (
    <>
      <div>
        <DropdownMenu defaultOpen={opened === ALL_SECTIONS}>
          <DropdownMenuTrigger className={SECTIONS_TRIGGER} {...{ [SECTIONS_KEY]: ALL_SECTIONS }}>
            <Menu className="size-5" aria-hidden />
            <span className="max-tablet:sr-only">{sectionsLabel}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            aria-label={sectionsLabel}
            className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
            onCloseAutoFocus={() => {
              if (!paletteAfterClose.current) return;
              paletteAfterClose.current = false;
              setTimeout(() => runHotkey('palette.open'), 0);
            }}
          >
            {/* Значков поиска и настроек в панели на этой ширине нет: они первым и последним пунктом этого меню. */}
            {extras.search && (
              <DropdownMenuItem
                onSelect={() => {
                  paletteAfterClose.current = true;
                }}
              >
                <Search className="size-4" aria-hidden />
                {extras.search}
              </DropdownMenuItem>
            )}
            {groups.map((group) => (
              <DropdownMenuGroup key={group.key}>
                <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                {group.columns.flatMap((column) => column.items).map((item) => (
                  <NavLink key={item.key} item={item} current={current.group === group.key && item.key === current.item} className={LIST_ITEM} />
                ))}
              </DropdownMenuGroup>
            ))}
            {extras.settings && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild className={LIST_ITEM}>
                  <Link href={extras.settings.href} aria-current={current.settings ? 'page' : undefined}>
                    <Settings className="size-4" aria-hidden />
                    {extras.settings.label}
                  </Link>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
