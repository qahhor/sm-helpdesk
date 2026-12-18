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

export function AgentHotkeys({ locale, sections, labels }: { locale: string; sections: { label: string; href: string; group: string }[]; labels: AgentHotkeysLabels }) {
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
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
