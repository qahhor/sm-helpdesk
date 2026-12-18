'use client';

import { Circle, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { Link, usePathname } from '@/i18n/navigation';
import { useSearchParams } from 'next/navigation';
import { SectionLabel } from '@/ui/components/typography';
import { cn } from '@/ui/cn';
import { GROUP_TAB } from '@/ui/menu-trigger';
import { STAFF_NAV_ICONS } from './nav-icons';
import { isUnder, matchNav } from './nav-match';

// Оболочка рабочего места по прототипу Smartup Web (план U2, шаг U2-3; решение 0382). Сверху четыре группы ссылками,
// слева меню текущей группы. От 1024 до 1280 px меню свёрнуто до значков (решение владельца 12.12.2026, лист UX
// холста): подпись читает программа экранного доступа и показывает всплывающая подсказка. Шире 1280 px значок и
// подпись, сверху название группы. Ниже 1024 px меню группы нет: все разделы в кнопке "Разделы" шапки.

export type StaffNavItem = { key: string; href: string; label: string; match: string[] };
export type StaffNavGroup = { key: string; label: string; href: string; items: StaffNavItem[] };

/** Раздел настроек ведёт свою левую колонку "Разделы настроек": меню группы там не показывается. */
const SETTINGS = '/agent/settings';

function useCurrent(groups: readonly StaffNavGroup[]) {
  const pathname = usePathname();
  const search = useSearchParams();
  const chat = isUnder(pathname, '/agent/tickets') && search.get('inbox') === 'chats' && !search.has('queue');
  return { pathname, found: matchNav(chat ? '/agent/chats' : pathname, groups) };
}

/** Группы разделов в шапке от 1024 px: ссылка на первый пункт группы, текущая отмечена aria-current и полосой. */
export function GroupTabs({ groups }: { groups: StaffNavGroup[] }) {
  const { found } = useCurrent(groups);
  return (
    <div className="hidden items-center gap-1 laptop:flex">
      {groups.map((group) => (
        <Link key={group.key} href={group.href} aria-current={found?.group === group.key ? 'true' : undefined} className={GROUP_TAB}>
          {group.label}
        </Link>
      ))}
    </div>
  );
}

const ITEM =
  'flex min-h-control items-center gap-3 rounded-control px-2.5 py-1 text-sm motion-safe:transition-colors text-foreground outline-none hover:bg-card-soft ' +
  'focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-selected aria-[current=page]:font-semibold ' +
  'aria-[current=page]:text-selected-foreground';
/** Свёрнутое меню (1024-1279 px): только значок. */
const RAIL_ITEM = 'max-desktop:size-control max-desktop:justify-center max-desktop:px-0';
/** Выбор "развернуть" на 1024-1279 px помнит браузер (не данные клиента). */
const EXPANDED_KEY = 'hub.sideNav.expanded';
const EXPANDED_EVENT = 'hub-side-nav-expanded';

function subscribeExpanded(onChange: () => void) {
  window.addEventListener(EXPANDED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EXPANDED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}
// Предпочтения для двух диапазонов независимы. Если браузер запрещает
// localStorage, переключатель остаётся рабочим до закрытия вкладки.
const COLLAPSED_KEY = 'hub.sideNav.collapsed';
// У чатов отдельная настройка: вторая колонка занята списком диалогов.
const CHAT_EXPANDED_KEY = 'hub.sideNav.chatsExpanded';
const local = new Map<string, boolean>();
function readPreference(key: string) {
  try {
    return local.get(key) ?? (window.localStorage.getItem(key) === '1');
  } catch {
    return local.get(key) ?? false;
  }
}
const readExpanded = () => readPreference(EXPANDED_KEY);
const readCollapsed = () => readPreference(COLLAPSED_KEY);
const readChatCollapsed = () => !readPreference(CHAT_EXPANDED_KEY);
function flipPreference(key: string) {
  const next = !readPreference(key);
  try {
    window.localStorage.setItem(key, next ? '1' : '0');
    local.delete(key);
  } catch {
    local.set(key, next);
  }
  window.dispatchEvent(new Event(EXPANDED_EVENT));
}

/**
 * Меню группы слева. Группа по адресу страницы; страница вне групп (главная, профиль, уведомления) показывает первую
 * группу без отмеченного пункта. Фон колонки на всю высоту, сам список прилипает под шапкой и прокручивается в окне.
 */
export function AgentSideNav({ groups, label, toggle }: { groups: StaffNavGroup[]; label: string; toggle?: { expand: string; collapse: string } }) {
  const { pathname, found } = useCurrent(groups);
  // Развёрнуто на 1024-1279 px (лист UX холста, решение владельца 12.12.2026: кнопка внизу разворачивает меню).
  const expanded = useSyncExternalStore(subscribeExpanded, readExpanded, () => false);
  const chats = found?.item === 'chats';
  const collapsed = useSyncExternalStore(subscribeExpanded, chats ? readChatCollapsed : readCollapsed, () => chats);
  const rail = !expanded;
  const iconOnly = cn(rail && 'max-desktop:sr-only', collapsed && 'desktop:sr-only');
  if (isUnder(pathname, SETTINGS)) return null;
  const group = groups.find((entry) => entry.key === found?.group) ?? groups[0];
  if (!group) return null;
  return (
    <div data-side-nav="" className="hidden shrink-0 border-e border-border bg-card laptop:block">
      <nav aria-label={label} className={cn('sticky top-header flex max-h-below-header flex-col overflow-y-auto px-2.5 pt-2 pb-5', !collapsed && 'desktop:w-side-nav', expanded && 'max-desktop:w-side-nav')}>
        <SectionLabel className={cn('px-2.5 pt-3 pb-2', iconOnly)}>{group.label}</SectionLabel>
        <ul className={cn('flex flex-col gap-1', rail && 'max-desktop:items-center', collapsed && 'desktop:items-center')}>
          {group.items.map((item) => {
            const Icon = STAFF_NAV_ICONS[item.key] ?? Circle;
            return (
              <li key={item.key}>
                <Link href={item.href} aria-current={found?.item === item.key ? 'page' : undefined} title={item.label} className={cn(ITEM, rail && RAIL_ITEM, collapsed && 'desktop:size-control desktop:justify-center desktop:px-0')}>
                  <Icon className="size-4.5 shrink-0" aria-hidden />
                  <span className={iconOnly}>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        {toggle && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? toggle.collapse : toggle.expand}
            title={expanded ? toggle.collapse : toggle.expand}
            onClick={() => flipPreference(EXPANDED_KEY)}
            className={cn(
              'mt-4 inline-flex size-control items-center justify-center rounded-control text-secondary-foreground outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring desktop:hidden',
              rail && 'self-center',
            )}
          >
            {expanded ? <PanelLeftClose className="size-4.5" aria-hidden /> : <PanelLeftOpen className="size-4.5" aria-hidden />}
          </button>
        )}
        {toggle && (
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-label={collapsed ? toggle.expand : toggle.collapse}
            title={collapsed ? toggle.expand : toggle.collapse}
            onClick={() => flipPreference(chats ? CHAT_EXPANDED_KEY : COLLAPSED_KEY)}
            className={cn(
              'mt-4 hidden min-h-control items-center gap-3 rounded-control px-2.5 text-sm text-secondary-foreground outline-none hover:bg-card-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring desktop:inline-flex',
              collapsed && 'size-control self-center justify-center px-0',
            )}
          >
            {collapsed ? <PanelLeftOpen className="size-4.5" aria-hidden /> : <PanelLeftClose className="size-4.5" aria-hidden />}
            {!collapsed && <span>{toggle.collapse}</span>}
          </button>
        )}
      </nav>
    </div>
  );
}
