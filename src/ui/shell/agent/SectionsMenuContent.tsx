'use client';

import { ChevronDown, Menu, Search, Settings } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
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
import { SECTIONS_TRIGGER } from '@/ui/menu-trigger';
import { ALL_SECTIONS, type NavGroupView, type NavLinkView, SECTIONS_KEY, type SectionsMenuContentProps } from './SectionsMenu';

// Мегаменю в тёмной панели по снимку 3.04 Smartup Web: панель цвета шапки, колонки подразделов с заголовками.
// Текущий раздел отмечен aria-current="page", жирным начертанием и полосой в начале строки, а не только цветом.
const MEGA_ITEM =
  'border-s-2 border-transparent text-header-foreground data-[highlighted]:bg-header-foreground/10 data-[highlighted]:text-header-foreground ' +
  'aria-[current=page]:border-primary aria-[current=page]:font-semibold';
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

function MegaPanel({ group, currentItem }: { group: NavGroupView; currentItem: string | null }) {
  return (
    <DropdownMenuContent
      align="start"
      aria-label={group.label}
      className="max-w-(--radix-dropdown-menu-content-available-width) border-header-foreground/10 bg-header p-3 text-header-foreground"
    >
      <div className="flex flex-wrap gap-4">
        {group.columns.map((column) => (
          <DropdownMenuGroup key={column.key} className="flex w-mega-column flex-col gap-1">
            {column.title && <DropdownMenuLabel className="uppercase text-header-foreground">{column.title}</DropdownMenuLabel>}
            {column.items.map((item) => (
              <NavLink key={item.key} item={item} current={item.key === currentItem} className={MEGA_ITEM} />
            ))}
          </DropdownMenuGroup>
        ))}
      </div>
    </DropdownMenuContent>
  );
}

/**
 * Сами меню разделов (Radix). Подгружаются при первом обращении к кнопке (SectionsMenu); меню нажатой кнопки сразу
 * открыто: opened несёт ключ группы или ALL_SECTIONS для свёрнутой кнопки "Разделы". Клавиатура от Radix: Enter,
 * пробел и стрелка вниз открывают, стрелки ходят по пунктам всех колонок, Escape закрывает и возвращает фокус на кнопку.
 */
export default function SectionsMenuContent({ groups, sectionsLabel, extras, current, opened, focusFirst }: SectionsMenuContentProps) {
  // Палитра открывается после закрытия меню, когда Radix вернул фокус на кнопку "Разделы": закрытая палитра вернёт его туда же.
  const paletteAfterClose = useRef(false);
  // Меню, открытое при появлении (defaultOpen), ставит фокус на свой контейнер: признак "клавиатура" Radix видит только
  // нажатия после монтирования. Открытое с клавиатуры меню ведёт себя как обычное: фокус на первом пункте (проверка
  // W15, M2). Содержимое рисуется порталом, поэтому пункт ищется после кадра. Пункты поиска и настроек на ширине от
  // 1024 px скрыты: фокус встаёт на первый видимый пункт.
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
      <div className="hidden items-center gap-1 nav-full:flex">
        {groups.map((group) => (
          <DropdownMenu key={group.key} defaultOpen={opened === group.key}>
            <DropdownMenuTrigger className={SECTIONS_TRIGGER} aria-current={current.group === group.key ? 'true' : undefined} {...{ [SECTIONS_KEY]: group.key }}>
              {group.label}
              <ChevronDown className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <MegaPanel group={group} currentItem={current.group === group.key ? current.item : null} />
          </DropdownMenu>
        ))}
      </div>
      <div className="nav-full:hidden">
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
            {/* Ниже 1024 px значков поиска и настроек в панели нет: они первым и последним пунктом этого меню. */}
            {extras.search && (
              <DropdownMenuItem className="laptop:hidden" 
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
                <DropdownMenuSeparator className="laptop:hidden" />
                <DropdownMenuItem asChild className={cn(LIST_ITEM, 'laptop:hidden')}>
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
