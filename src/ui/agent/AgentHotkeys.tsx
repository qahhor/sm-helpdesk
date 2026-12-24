'use client';

import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { markHotkeysReady, runHotkey, useHotkey } from '@/ui/hotkeys/bus';
import { matchHotkey } from '@/ui/hotkeys/registry';
import type { PaletteLabels } from './CommandPalette';

const AgentCommands = lazy(() => import('./AgentCommands'));

// Клавиши рабочего места (UX-A-17, UX-S-14; план M3, задача 14): один слушатель на оболочку. Нажатие превращается
// в действие реестра, действие выполняет экран, который его зарегистрировал. Палитра и справка живут здесь.

export type AgentHotkeysLabels = PaletteLabels & {
  openTicket: string;
  helpTitle: string;
  actions: Record<string, string>;
  /** Подписи клавиш, у которых имя события не годится человеку: ArrowDown, ArrowUp (проверка интерфейса, U20). */
  keyNames: Record<string, string>;
};

const isField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

function focusListControl(kind: 'search' | 'filter') {
  const active = document.activeElement;
  const dialog = active?.closest('[role="dialog"],dialog[open]') ?? Array.from(document.querySelectorAll('[role="dialog"],dialog[open]')).at(-1);
  const root = dialog ?? document.querySelector('main');
  if (!root) return false;
  const selector = kind === 'search'
    ? 'input[type="search"], input[name="q"]:not([type="hidden"]), input[data-list-search], details:not([open]) > summary[data-open-search]'
    : '[data-list-filter], form[role="search"] button[aria-controls*="filter"], form[role="search"] select, form[method="get"] select, [role="search"] select';
  let scope = active && root.contains(active) ? active.closest('form,section,[data-search-scope]') : null;
  while (true) {
    const controls = Array.from((scope ?? root).querySelectorAll<HTMLElement>(selector)).filter((el) =>
      !el.matches(':disabled,[readonly]') && !el.closest('[inert],[aria-hidden="true"]') && el.getClientRects().length);
    // В узкой очереди сортировка стоит перед кнопкой, раскрывающей остальные фильтры.
    const target = kind === 'filter'
      ? controls.find(el => el.matches('[data-list-filter], button[aria-controls*="filter"]')) ?? controls[0]
      : controls[0];
    if (target) {
      if (target.matches('button,summary') && target.getAttribute('aria-expanded') !== 'true') target.click();
      target.focus();
      if (target instanceof HTMLInputElement) target.select();
      return true;
    }
    if (!scope || scope === root || scope.matches('[data-search-scope]')) return false;
    const outer = scope.parentElement?.closest('section,[data-search-scope]');
    scope = outer && root.contains(outer) ? outer : null;
  }
}

export function AgentHotkeys({ locale, sections, labels }: { locale: string; sections: { label: string; href: string; group: string }[]; labels: AgentHotkeysLabels }) {
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      const action = matchHotkey(event, isField(event.target));
      if (action && runHotkey(action)) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    // Слушатель подключён: по этой отметке браузерные тесты ждут, когда клавиши начнут работать. Страница с заготовкой
    // загрузки держит отметку, пока её собственные клавиши не подключены (KeysPending, решение 0320).
    const unmark = markHotkeysReady(document.documentElement);
    return () => {
      window.removeEventListener('keydown', onKey);
      unmark();
    };
  }, []);

  useHotkey('table.search', useCallback(() => focusListControl('search'), []));
  useHotkey('table.filter', useCallback(() => focusListControl('filter'), []));
  useHotkey('palette.open', useCallback(() => setPalette(true), []));
  useHotkey('help.open', useCallback(() => setHelp(true), []));

  // До первого вызова сотруднику нужен только обработчик клавиш.
  if (!palette && !help) return null;
  return (
    <Suspense fallback={null}>
      <AgentCommands locale={locale} sections={sections} labels={labels} palette={palette} help={help}
        setPalette={setPalette} setHelp={setHelp} />
    </Suspense>
  );
}
