'use client';

import { ChevronDown, Menu } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { SECTIONS_TRIGGER } from '@/ui/menu-trigger';

export type NavGroupView = { key: string; label: string; items: { key: string; href: string; label: string }[] };

/** Свёрнутая кнопка "Разделы": одно меню со всеми группами. */
export const ALL_SECTIONS = '*';

// Сами меню (Radix с расчётом места на экране) в первый экран рабочего места не входят, как меню пользователя и
// языка: код подгружается, когда сотрудник навёл указатель, перешёл на кнопку с клавиатуры или нажал её (план W15,
// B1.3: запас бюджета скриптов первого экрана; tests/e2e/budget-agent.spec.ts).
const loadMenus = () => import('./SectionsMenuContent');
const SectionsMenuContent = lazy(loadMenus);

/**
 * Группы разделов в верхней панели. Шире 1200 px пять кнопок, у каждой своё меню.
 * При 1200 px и уже группы свёрнуты в одну кнопку "Разделы", как в Smartup Web. На телефоне у кнопки остаётся
 * значок, название читает программа экранного доступа.
 */
export function SectionsMenu({ groups, sectionsLabel, emptyLabel }: { groups: NavGroupView[]; sectionsLabel: string; emptyLabel: string }) {
  // Ключ нажатой кнопки: с него меню загружены и остаются на странице, меню этой кнопки открыто сразу.
  const [opened, setOpened] = useState<string | null>(null);
  const trigger = (key: string) => ({
    type: 'button' as const,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': false,
    'aria-busy': opened === key,
    'data-state': 'closed',
    className: SECTIONS_TRIGGER,
    onPointerEnter: loadMenus,
    onFocus: loadMenus,
    onClick: () => setOpened(key),
  });
  const buttons = (
    <>
      <div className="hidden items-center gap-1 nav-full:flex">
        {groups.map((group) => (
          <button key={group.key} {...trigger(group.key)}>
            {group.label}
            <ChevronDown className="size-4" aria-hidden />
          </button>
        ))}
      </div>
      <div className="nav-full:hidden">
        <button {...trigger(ALL_SECTIONS)}>
          <Menu className="size-5" aria-hidden />
          <span className="max-tablet:sr-only">{sectionsLabel}</span>
        </button>
      </div>
    </>
  );

  if (opened === null) return buttons;
  return (
    <Suspense fallback={buttons}>
      <SectionsMenuContent groups={groups} sectionsLabel={sectionsLabel} emptyLabel={emptyLabel} opened={opened} />
    </Suspense>
  );
}
