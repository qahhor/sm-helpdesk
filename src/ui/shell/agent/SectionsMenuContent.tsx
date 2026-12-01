'use client';

import { ChevronDown, Menu } from 'lucide-react';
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
import { ALL_SECTIONS, type NavGroupView } from './SectionsMenu';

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
export default function SectionsMenuContent({ groups, sectionsLabel, emptyLabel, opened }: { groups: NavGroupView[]; sectionsLabel: string; emptyLabel: string; opened: string }) {
  return (
    <>
      <div className="hidden items-center gap-1 nav-full:flex">
        {groups.map((group) => (
          <DropdownMenu key={group.key} defaultOpen={opened === group.key}>
            <DropdownMenuTrigger className={SECTIONS_TRIGGER}>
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
          <DropdownMenuTrigger className={SECTIONS_TRIGGER}>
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
