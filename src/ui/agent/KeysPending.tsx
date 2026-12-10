'use client';

import { createContext, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createKeysGate } from '@/ui/hotkeys/bus';

// Готовность клавиш у страницы с заготовкой загрузки (UX7-г, П4; решения 0291, 0320). Оболочка рабочего места ставит
// отметку html[data-hotkeys=ready], как только подключает свой слушатель, а то, на что действуют клавиши страницы
// (строки очереди), живёт в содержимом под Suspense. Оно появляется позже оболочки: при первом показе React оживляет
// содержимое под Suspense отдельным проходом, при смене списка на экране сначала заготовка. KeysPending держит отметку,
// пока внутри нет ни одного KeysReady; KeysReady ставится в содержимое. Страница без KeysPending (обращение) отметку
// не держит: оболочка ставит её сразу, как раньше.

const GateContext = createContext<ReturnType<typeof createKeysGate> | null>(null);

/** Обёртка над границей Suspense: держит клавиши неготовыми, пока внутри нет содержимого с KeysReady. */
export function KeysPending({ children }: { children: ReactNode }) {
  const [gate] = useState(createKeysGate);
  // Эффект раскладки: отметка снимается в том же коммите, что показывает страницу и меняет адрес, раньше эффекта
  // оболочки, который ставит отметку при первом показе.
  useLayoutEffect(() => {
    gate.open();
    return gate.close;
  }, [gate]);
  return <GateContext.Provider value={gate}>{children}</GateContext.Provider>;
}

/** Содержимое страницы на экране: клавиши страницы подключены. Ставится рядом с ними, внутри границы Suspense. */
export function KeysReady() {
  const gate = useContext(GateContext);
  const leave = useRef<(() => void) | null>(null);
  // Приход в обычном эффекте: в том же проходе подключаются обработчики клавиш страницы (useHotkey тоже эффект).
  useEffect(() => {
    if (!gate) return;
    leave.current = gate.arrive();
    return () => {
      leave.current?.();
      leave.current = null;
    };
  }, [gate]);
  // Уход в эффекте раскладки: заготовка, сменившая содержимое, снимает отметку в том же коммите.
  useLayoutEffect(
    () => () => {
      leave.current?.();
      leave.current = null;
    },
    [],
  );
  return null;
}
