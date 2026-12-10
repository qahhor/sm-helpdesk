'use client';

import { useEffect, useSyncExternalStore } from 'react';

// Обработчики клавиш и команды палитры, которые регистрируют экраны (план M3, задача 14). Последний
// зарегистрированный обработчик действия главный: окно поверх страницы перехватывает клавиши страницы.

type Handler = () => void;

const handlers = new Map<string, Handler[]>();

/** Пока компонент на экране, действие клавиши выполняет handler. */
export function useHotkey(action: string, handler: Handler, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const list = handlers.get(action) ?? [];
    list.push(handler);
    handlers.set(action, list);
    return () => {
      const current = handlers.get(action) ?? [];
      handlers.set(
        action,
        current.filter((h) => h !== handler),
      );
    };
  }, [action, handler, enabled]);
}

/** Выполнить действие клавиши. false: на этом экране у действия нет обработчика. */
export function runHotkey(action: string): boolean {
  const handler = handlers.get(action)?.at(-1);
  if (!handler) return false;
  handler();
  return true;
}

// Отметка готовности клавиш html[data-hotkeys=ready] (по ней браузерные тесты ждут, когда клавиши начнут работать).
// Оболочка ставит её, только пока ни одна страница не держит клавиши (UX7-г, П4; решения 0291, 0320): страница
// с заготовкой загрузки держит их, пока её содержимого с собственными клавишами нет на экране.

let holds = 0;
const holdListeners = new Set<() => void>();
const notifyHold = () => {
  for (const listener of holdListeners) listener();
};

/** Держать клавиши неготовыми. Возвращает "отпустить"; повторный вызов ничего не меняет. */
export function holdHotkeys(): () => void {
  holds += 1;
  notifyHold();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    notifyHold();
  };
}

/** Ставит отметку готовности на root, пока клавиши никто не держит. Возвращает "снять отметку". */
export function markHotkeysReady(root: { dataset: Record<string, string | undefined> }): () => void {
  const sync = () => {
    if (holds > 0) delete root.dataset.hotkeys;
    else root.dataset.hotkeys = 'ready';
  };
  sync();
  holdListeners.add(sync);
  return () => {
    holdListeners.delete(sync);
    delete root.dataset.hotkeys;
  };
}

/**
 * Ворота клавиш страницы: открытые держат клавиши, пока на экране нет ни одного содержимого (arrive). Страница
 * открывает их при показе и закрывает при уходе; содержимое под Suspense сообщает о себе, когда его клавиши подключены.
 */
export function createKeysGate(): { open: () => void; close: () => void; arrive: () => () => void } {
  let opened = false;
  let arrived = 0;
  let release: (() => void) | null = null;
  const sync = () => {
    const hold = opened && arrived === 0;
    if (hold && !release) release = holdHotkeys();
    if (!hold && release) {
      release();
      release = null;
    }
  };
  return {
    open: () => {
      opened = true;
      sync();
    },
    close: () => {
      opened = false;
      sync();
    },
    arrive: () => {
      arrived += 1;
      sync();
      let left = false;
      return () => {
        if (left) return;
        left = true;
        arrived -= 1;
        sync();
      };
    },
  };
}

export type Command = { id: string; label: string; group: string; run: () => void };

const commandSets = new Map<string, Command[]>();
const listeners = new Set<() => void>();
let snapshot: Command[] = [];
const publish = () => {
  snapshot = [...commandSets.values()].flat();
  for (const listener of listeners) listener();
};

/** Команды экрана для палитры: пока компонент на экране. */
export function useCommands(key: string, commands: Command[]): void {
  useEffect(() => {
    commandSets.set(key, commands);
    publish();
    return () => {
      commandSets.delete(key);
      publish();
    };
  }, [key, commands]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const EMPTY: Command[] = [];

/** Текущие команды экранов. */
export function useScreenCommands(): Command[] {
  return useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
}
