'use client';

import { ChevronDown, Menu } from 'lucide-react';
import { type ComponentType, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from '@/i18n/navigation';
import { SECTIONS_TRIGGER } from '@/ui/menu-trigger';
import { isUnder, matchNav } from './nav-match';

export type NavLinkView = { key: string; href: string; label: string; match: string[] };
export type NavColumnView = { key: string; title?: string; items: NavLinkView[] };
export type NavGroupView = { key: string; label: string; columns: NavColumnView[] };
/** Пункты свёрнутого меню "Разделы" ниже 1024 px: там же поиск и настройки, значков в панели на этой ширине нет. */
export type NavExtras = { search?: string; settings?: { href: string; label: string; match: string } };
/** Текущая группа, пункт и признак "открыт раздел настроек". */
export type NavCurrent = { group: string | null; item: string | null; settings: boolean };

/** Свёрнутая кнопка "Разделы": одно меню со всеми группами. */
export const ALL_SECTIONS = '*';
/** Признак кнопки группы: по нему фокус возвращается на ту же кнопку после подмены лёгких кнопок на меню. */
export const SECTIONS_KEY = 'data-sections-key';

export type SectionsMenuContentProps = {
  groups: NavGroupView[];
  sectionsLabel: string;
  extras: NavExtras;
  current: NavCurrent;
  /** Меню этой кнопки открыто сразу; null: меню загружены заранее, все закрыты. */
  opened: string | null;
  /** Открыто с клавиатуры: фокус встаёт на первый пункт. */
  focusFirst: boolean;
};

// Сами меню (Radix с расчётом места на экране) в первый экран рабочего места не входят, как меню пользователя и
// языка: код подгружается, когда сотрудник навёл указатель, перешёл на кнопку с клавиатуры или нажал её (план W15,
// B1.3: запас бюджета скриптов первого экрана; tests/e2e/budget-agent.spec.ts).
//
// Загруженный компонент лежит в состоянии, а не в React.lazy (проверка W15, I2 и M2; решение 0228): lazy запоминает
// отказ загрузки навсегда и бросает его при отрисовке, а панель стоит в макете рабочего места, поэтому один сбой сети
// или новая сборка на сервере заменяли всё рабочее место экраном ошибки. Здесь отказ остаётся в панели: сообщение и
// повтор следующим нажатием. Лёгкие кнопки не размонтируются до конца загрузки, фокус с них не уходит.
const loadMenus = () => import('./SectionsMenuContent');

/** Лёгкая кнопка группы до загрузки кода меню: выглядит и называется как кнопка меню, отмечает текущую группу. */
function LightTrigger({ menuKey, busy, current, onLoad, onOpen, children }: { menuKey: string; busy: boolean; current?: boolean; onLoad: () => void; onOpen: (key: string, keyboard: boolean) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-expanded={false}
      aria-busy={busy}
      aria-current={current ? 'true' : undefined}
      data-state="closed"
      {...{ [SECTIONS_KEY]: menuKey }}
      className={SECTIONS_TRIGGER}
      onPointerEnter={onLoad}
      onFocus={onLoad}
      // Нажатие с клавиатуры (Enter, пробел) приходит событием click без указателя: detail равен нулю.
      onClick={(event) => onOpen(menuKey, event.detail === 0)}
      // Стрелка вниз открывает меню, как у загруженного меню, и до первого нажатия.
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown') return;
        event.preventDefault();
        onOpen(menuKey, true);
      }}
    >
      {children}
    </button>
  );
}

type Loaded = { Menus: ComponentType<SectionsMenuContentProps>; opened: string | null; focusFirst: boolean; refocus: string | null };

/**
 * Группы разделов в верхней панели (план U1, решение 1; решение 0299). Шире 1200 px кнопка на группу, каждая открывает
 * мегаменю с колонками подразделов; кнопка текущей группы отмечена (aria-current и полоса снизу). При 1200 px и уже
 * группы свёрнуты в одну кнопку "Разделы", как в Smartup Web; ниже 1024 px в ней же поиск и настройки. На телефоне у
 * кнопки остаётся значок, название читает программа экранного доступа.
 */
export function SectionsMenu({
  groups,
  sectionsLabel,
  extras,
  loadingLabel,
  failedLabel,
}: {
  groups: NavGroupView[];
  sectionsLabel: string;
  extras: NavExtras;
  loadingLabel: string;
  failedLabel: string;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // Ключ нажатой кнопки, пока код меню грузится: её меню откроется сразу после загрузки.
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const wanted = useRef<{ key: string; keyboard: boolean } | null>(null);
  const loading = useRef(false);
  const pathname = usePathname();
  const current = useMemo<NavCurrent>(() => {
    const found = matchNav(pathname, groups.map((group) => ({ key: group.key, items: group.columns.flatMap((column) => column.items) })));
    return { group: found?.group ?? null, item: found?.item ?? null, settings: extras.settings ? isUnder(pathname, extras.settings.match) : false };
  }, [pathname, groups, extras.settings]);

  const load = () => {
    if (loading.current) return;
    loading.current = true;
    loadMenus()
      .then((module) => {
        const want = wanted.current;
        // Кнопка в фокусе заменяется кнопкой меню: фокус возвращается на неё же (если меню не открывается само).
        const active = document.activeElement;
        const focused = active instanceof HTMLElement && root.current?.contains(active) ? active.getAttribute(SECTIONS_KEY) : null;
        setPending(null);
        setFailed(false);
        setLoaded({ Menus: module.default, opened: want?.key ?? null, focusFirst: want?.keyboard ?? false, refocus: want ? null : focused });
      })
      .catch(() => {
        // Отказ загрузки: кнопки остаются, сообщение только после нажатия (наведение и фокус грузят молча).
        loading.current = false;
        if (wanted.current) setFailed(true);
        wanted.current = null;
        setPending(null);
      });
  };

  useLayoutEffect(() => {
    if (!loaded?.refocus) return;
    const next = [...(root.current?.querySelectorAll<HTMLElement>(`[${SECTIONS_KEY}]`) ?? [])].find((node) => node.getAttribute(SECTIONS_KEY) === loaded.refocus && node.offsetParent !== null);
    next?.focus();
  }, [loaded]);

  const open = (key: string, keyboard: boolean) => {
    wanted.current = { key, keyboard };
    setFailed(false);
    setPending(key);
    load();
  };
  return (
    <div ref={root} className="relative flex items-center">
      {loaded ? (
        <loaded.Menus groups={groups} sectionsLabel={sectionsLabel} extras={extras} current={current} opened={loaded.opened} focusFirst={loaded.focusFirst} />
      ) : (
        <>
          <div className="hidden items-center gap-1 nav-full:flex">
            {groups.map((group) => (
              <LightTrigger key={group.key} menuKey={group.key} busy={pending === group.key} current={current.group === group.key} onLoad={load} onOpen={open}>
                {group.label}
                <ChevronDown className="size-4" aria-hidden />
              </LightTrigger>
            ))}
          </div>
          <div className="nav-full:hidden">
            <LightTrigger menuKey={ALL_SECTIONS} busy={pending === ALL_SECTIONS} onLoad={load} onOpen={open}>
              <Menu className="size-5" aria-hidden />
              <span className="max-tablet:sr-only">{sectionsLabel}</span>
            </LightTrigger>
          </div>
        </>
      )}
      {/* Область объявлений есть, только пока есть что сказать: загрузка слышна программе экранного доступа, отказ
          виден под панелью. Пустая постоянная область с ролью status была бы второй такой областью на каждой
          странице рабочего места рядом с итогом действия самой страницы. */}
      {(failed || pending !== null) && (
        <span
          role="status"
          className={failed ? 'absolute start-0 top-full z-50 mt-2 w-max max-w-xs rounded-control border border-border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-card' : 'sr-only'}
        >
          {failed ? failedLabel : loadingLabel}
        </span>
      )}
    </div>
  );
}
