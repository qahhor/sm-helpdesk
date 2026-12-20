'use client';

import { Link, usePathname } from '@/i18n/navigation';
import { clsx as cn } from 'clsx';
import { LinkPending } from '@/ui/components/LinkPending';
import { GROUP_TAB } from '@/ui/menu-trigger';
import { type ClientNavItem, isActive } from './nav-config';
import { NAV_ICONS } from './nav-icons';

/**
 * Навигация кабинета на планшете и компьютере.
 * placement="header": от 1024 px подписи в тёмной шапке, текущий раздел белый и полужирный с зелёной полосой у нижнего
 * края шапки, как группы рабочего места (план U2, шаг U2-5е; холст "2 · Кабинет и обращения").
 * При крупном системном шрифте подписи не помещаются: меню прокручивается вбок внутри шапки, страница не уезжает (UX-C-12).
 * placement="row": от 600 до 1023 px строка со значками под шапкой: в шапке этой ширины меню не помещается.
 * Пока раздел открывается, у пункта полоса ожидания (LinkPending): скелетонов у главной и обращений нет (решение 0470).
 */
export function TopNav({ items, label, placement = 'row' }: { items: ClientNavItem[]; label: string; placement?: 'header' | 'row' }) {
  const pathname = usePathname();
  if (placement === 'header') {
    return (
      <nav aria-label={label} data-nav="header" className="hidden min-w-0 items-center gap-1 self-stretch overflow-x-auto overflow-y-hidden laptop:flex">
        {items.map((item) => (
          <Link key={item.key} href={item.href} prefetch={item.key === 'help' ? null : false} aria-current={isActive(pathname, item.href) ? 'page' : undefined} className={`${GROUP_TAB} shrink-0`}>
            {item.label}
            <LinkPending />
          </Link>
        ))}
      </nav>
    );
  }
  return (
    <nav aria-label={label} data-nav="top" className="hidden border-b border-border bg-card tablet:block laptop:hidden">
      <div className="mx-auto flex max-w-client gap-1 px-4">
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = NAV_ICONS[item.key];
          return (
            <Link
              key={item.key}
              href={item.href}
              prefetch={item.key === 'help' ? null : false}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative inline-flex h-row items-center gap-2 border-b-2 px-3 text-sm outline-none',
                'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                active
                  ? 'border-primary font-bold text-link'
                  : 'border-transparent font-medium text-secondary-foreground hover:text-foreground',
              )}
            >
              <Icon className="size-5" aria-hidden />
              {item.label}
              <LinkPending />
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
