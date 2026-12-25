'use client';

import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { cn } from '@/ui/cn';

// Вкладки на одной странице по образцу WAI-ARIA Tabs (решение 0674). Tabs открывает разделы адресом, а здесь все
// разделы уже на странице: закрытый скрыт атрибутом hidden, поэтому набранное в его полях не теряется, а форма
// работает как прежде. Ссылка на якорь внутри раздела открывает его сама. С memoryKey открытый раздел помнится до
// закрытия вкладки браузера: перечитанная после действия страница не возвращает человека в первый.

export type PanelTab = { key: string; label: string; content: ReactNode };

const subscribeNever = () => () => undefined;
function remembered(memoryKey: string | undefined): string | null {
  if (!memoryKey) return null;
  try {
    return sessionStorage.getItem(memoryKey);
  } catch {
    return null;
  }
}

/** Вкладка, на которую переводит клавиша: стрелки по кругу, Home и End на края. Остальные клавиши: undefined. */
export function nextTabKey(keys: readonly string[], current: string, pressed: string): string | undefined {
  const at = keys.indexOf(current);
  if (pressed === 'ArrowRight') return keys[(at + 1) % keys.length];
  if (pressed === 'ArrowLeft') return keys[(at - 1 + keys.length) % keys.length];
  if (pressed === 'Home') return keys[0];
  if (pressed === 'End') return keys.at(-1);
  return undefined;
}

export function PanelTabs({
  label, tabs, initial, pinned = false, memoryKey, testId,
}: {
  /** Имя списка вкладок для чтения с экрана. */
  label: string;
  tabs: PanelTab[];
  /** Вкладка до выбора человека. Нет такой: первая. */
  initial?: string;
  /** initial пришла из адреса (итог действия внутри неё) и важнее запомненной. */
  pinned?: boolean;
  /** Ключ sessionStorage. Не задан: вкладка не запоминается. */
  memoryKey?: string;
  testId?: string;
}) {
  const keys = tabs.map((tab) => tab.key);
  const first = initial && keys.includes(initial) ? initial : keys[0];
  // Запомненная вкладка читается после оживления страницы: сервер её не знает и рисует первую.
  const kept = useSyncExternalStore(subscribeNever, () => remembered(memoryKey), () => null);
  const [chosen, setChosen] = useState<string | null>(null);
  const setOpen = useCallback((key: string) => {
    setChosen(key);
    if (!memoryKey) return;
    try {
      sessionStorage.setItem(memoryKey, key);
    } catch {
      // Хранилище закрыто настройками браузера: вкладка просто не запомнится.
    }
  }, [memoryKey]);
  const open = chosen ?? (pinned ? null : kept) ?? first;
  const current = open && keys.includes(open) ? open : first;
  const id = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reveal = (hash: string) => {
      const target = hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
      const key = target?.closest<HTMLElement>('[data-tab-panel]')?.dataset.tabPanel;
      if (!key || !root.current?.contains(target)) return;
      setOpen(key);
      // Скрытое браузер не прокручивает: после показа вкладки прокрутка повторяется.
      requestAnimationFrame(() => target?.scrollIntoView({ block: 'start' }));
    };
    const onHash = () => reveal(location.hash);
    // Повторное нажатие той же ссылки адрес не меняет, и hashchange не приходит.
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
      if (link) reveal(link.getAttribute('href')!);
    };
    const element = root.current;
    onHash();
    window.addEventListener('hashchange', onHash);
    element?.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('hashchange', onHash);
      element?.removeEventListener('click', onClick);
    };
  }, [setOpen]);

  if (!current) return null;
  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = nextTabKey(keys, current, event.key);
    if (!next) return;
    event.preventDefault();
    setOpen(next);
    root.current?.querySelector<HTMLButtonElement>(`[data-panel-tab="${next}"]`)?.focus();
  };

  return (
    <div ref={root} className="flex min-w-0 flex-col gap-3" data-testid={testId} data-open={current}>
      <div role="tablist" aria-label={label} className="flex flex-wrap gap-1 border-b border-border">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={`${id}-${tab.key}`}
            data-panel-tab={tab.key}
            aria-selected={tab.key === current}
            aria-controls={`${id}-${tab.key}-panel`}
            tabIndex={tab.key === current ? 0 : -1}
            onClick={() => setOpen(tab.key)}
            onKeyDown={move}
            className={cn(
              'inline-flex min-h-control items-center border-b-2 px-2 text-sm motion-safe:transition-colors focus-ring-inset',
              tab.key === current ? 'border-primary font-semibold text-selected-foreground' : 'border-transparent font-medium text-secondary-foreground hover:text-foreground',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.key}
          role="tabpanel"
          id={`${id}-${tab.key}-panel`}
          aria-labelledby={`${id}-${tab.key}`}
          data-tab-panel={tab.key}
          hidden={tab.key !== current}
          className={cn('min-w-0 flex-col gap-4', tab.key === current && 'flex')}
        >
          {tab.content}
        </div>
      ))}
    </div>
  );
}
