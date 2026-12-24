'use client';

import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { cn } from '@/ui/cn';

// Боковая панель статьи (план HDK3, А3): всё, кроме текста, во вкладках "Проверка", "Свойства", "История", "Связи" и
// "Показатели". Содержимое закрытой вкладки остаётся на странице скрытым: набранное в её полях не теряется, а форма
// работает как прежде. Ссылка на якорь внутри вкладки ("К готовности", итог действия, "Показать все" источники)
// открывает её вкладку сама. Открытая вкладка статьи помнится до закрытия вкладки браузера: перечитанная после действия
// страница не возвращает сотрудника из "Истории" в "Проверку".

export const ARTICLE_PANEL_KEYS = ['check', 'properties', 'history', 'links', 'metrics'] as const;
export type ArticlePanelKey = (typeof ARTICLE_PANEL_KEYS)[number];
export type ArticlePanelLabels = Record<ArticlePanelKey | 'label', string>;
export type ArticlePanelContent = Partial<Record<ArticlePanelKey, ReactNode>>;

const memory = (number: number) => `hub:article-tab:${number}`;
const subscribeNever = () => () => undefined;
function remembered(number: number): ArticlePanelKey | null {
  try {
    const kept = sessionStorage.getItem(memory(number));
    return ARTICLE_PANEL_KEYS.find((key) => key === kept) ?? null;
  } catch {
    return null;
  }
}

export function ArticlePanels({ number, labels, content, initial = 'check' }: { number: number; labels: ArticlePanelLabels; content: ArticlePanelContent; initial?: ArticlePanelKey }) {
  const keys = ARTICLE_PANEL_KEYS.filter((key) => Boolean(content[key]));
  const first = keys.includes(initial) ? initial : keys[0];
  // Запомненная вкладка читается после оживления страницы: сервер её не знает и рисует первую.
  const kept = useSyncExternalStore(subscribeNever, () => remembered(number), () => null);
  const [chosen, setChosen] = useState<ArticlePanelKey | null>(null);
  const setOpen = useCallback((key: ArticlePanelKey) => {
    setChosen(key);
    try {
      sessionStorage.setItem(memory(number), key);
    } catch {
      // Хранилище закрыто настройками браузера: вкладка просто не запомнится.
    }
  }, [number]);
  // Вкладка из адреса (итог действия внутри неё) важнее запомненной.
  const open = chosen ?? (initial === 'check' ? kept : null) ?? first;
  const current = open && keys.includes(open) ? open : first;
  const id = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reveal = (hash: string) => {
      const target = hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
      const panel = target?.closest<HTMLElement>('[data-article-panel]');
      const key = ARTICLE_PANEL_KEYS.find((value) => value === panel?.dataset.articlePanel);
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

  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = keys.indexOf(current!);
    const next = event.key === 'ArrowRight' ? keys[(at + 1) % keys.length] : event.key === 'ArrowLeft' ? keys[(at - 1 + keys.length) % keys.length] : event.key === 'Home' ? keys[0] : event.key === 'End' ? keys.at(-1) : undefined;
    if (!next) return;
    event.preventDefault();
    setOpen(next);
    root.current?.querySelector<HTMLButtonElement>(`[data-panel-tab="${next}"]`)?.focus();
  };

  if (!current) return null;
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-3" data-testid="article-panels" data-open={current}>
      <div role="tablist" aria-label={labels.label} className="flex flex-wrap gap-1 border-b border-border">
        {keys.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`${id}-${key}`}
            data-panel-tab={key}
            aria-selected={key === current}
            aria-controls={`${id}-${key}-panel`}
            tabIndex={key === current ? 0 : -1}
            onClick={() => setOpen(key)}
            onKeyDown={move}
            className={cn(
              'inline-flex min-h-control items-center border-b-2 px-2 text-sm outline-none motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              key === current ? 'border-primary font-semibold text-selected-foreground' : 'border-transparent font-medium text-secondary-foreground hover:text-foreground',
            )}
          >
            {labels[key]}
          </button>
        ))}
      </div>
      {keys.map((key) => (
        <div key={key} role="tabpanel" id={`${id}-${key}-panel`} aria-labelledby={`${id}-${key}`} data-article-panel={key} hidden={key !== current} className={cn('min-w-0 flex-col gap-4', key === current && 'flex')}>
          {content[key]}
        </div>
      ))}
    </div>
  );
}
