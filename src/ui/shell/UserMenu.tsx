'use client';

import { CircleUserRound } from 'lucide-react';
import { lazy, Suspense, useRef, useState, useSyncExternalStore } from 'react';
import { useLocale } from '@/i18n/navigation';
import { localizedHref } from '@/i18n/paths';
import { clsx as cn } from 'clsx';
import { LABELLED_TRIGGER } from '@/ui/menu-trigger';

export type UserMenuLink = { href: string; label: string };

// Само меню (Radix) в первый экран не входит, как и меню языка: код подгружается,
// когда человек навёл указатель, перешёл на кнопку с клавиатуры или нажал её.
const loadMenu = () => import('./UserMenuContent');
const UserMenuContent = lazy(loadMenu);
const noSubscribe = () => () => {};

/**
 * Меню пользователя в шапке: имя, ссылки на свои разделы и выход.
 * Имя приходит с сервера из проверенной сессии. Выход это серверное действие.
 */
export function UserMenu({
  name,
  detail,
  label,
  links,
  signOutLabel,
  signOut,
  nameFrom = 'tablet',
}: {
  name: string;
  /** Организация клиента: на телефоне показывается в меню под именем. */
  detail?: string;
  label: string;
  links: UserMenuLink[];
  signOutLabel: string;
  signOut: () => Promise<void>;
  /**
   * С какой ширины имя видно рядом со значком. Кабинету клиента с 1024 px шапку делит меню разделов (план U2, шаг
   * U2-5е), поэтому имя у него с 1280 px; без этого при крупном системном шрифте шапка уезжала вбок (UX-C-12).
   */
  nameFrom?: 'tablet' | 'laptop' | 'desktop';
}) {
  const [opened, setOpened] = useState(false);
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false);
  const locale = useLocale();
  const restoreFocus = useRef(false);
  const content = (
    <>
      <CircleUserRound className="size-5" aria-hidden />
      {/* На телефоне в шапке остаётся значок, имя читает программа экранного доступа. */}
      <span className={cn('max-w-40 truncate', nameFrom === 'laptop' ? 'max-laptop:sr-only' : nameFrom === 'desktop' ? 'max-desktop:sr-only' : 'max-tablet:sr-only')}>{name}</span>
    </>
  );
  // Пока клиентские скрипты в пути, профиль и разделы по правам уже доступны
  // через обычное раскрытие HTML. При подключении меню сохраняем раннее открытие
  // и фокус. Выход с очисткой данных устройства остаётся в UserMenuContent.
  if (!ready && links.length) {
    return (
      <details
        className="relative"
        ref={(node) => {
          if (!node) return;
          if (node.open) setOpened(true);
          restoreFocus.current = node.contains(document.activeElement);
        }}
      >
        <summary title={label} className={cn(LABELLED_TRIGGER, 'cursor-pointer list-none [&::-webkit-details-marker]:hidden')}>
          {content}
        </summary>
        <div className="absolute end-0 top-full z-popover min-w-48 rounded-control border border-border bg-popover p-1 text-popover-foreground shadow-card">
          {links.map((link) => (
            <a key={link.href} href={localizedHref(locale, link.href)} className="flex min-h-control items-center rounded-control px-3 text-base hover:bg-accent">
              {link.label}
            </a>
          ))}
        </div>
      </details>
    );
  }
  const button = (
    <button
      ref={(node) => {
        if (node && restoreFocus.current) {
          restoreFocus.current = false;
          node.focus({ preventScroll: true });
        }
      }}
      type="button"
      title={label}
      aria-haspopup="menu"
      aria-expanded={false}
      aria-busy={opened}
      className={LABELLED_TRIGGER}
      onPointerEnter={loadMenu}
      onFocus={loadMenu}
      onClick={() => setOpened(true)}
    >
      {content}
    </button>
  );

  if (!opened) return button;
  return (
    <Suspense fallback={button}>
      <UserMenuContent label={label} name={name} nameFrom={nameFrom} detail={detail} links={links} signOutLabel={signOutLabel} signOut={signOut}>
        {content}
      </UserMenuContent>
    </Suspense>
  );
}
