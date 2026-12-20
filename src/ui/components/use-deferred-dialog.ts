'use client';

import { useState } from 'react';

const load = () => import('./dialog');
const warm = () => { void load().catch(() => undefined); };

// Подтверждения и просмотр вложений редко нужны сразу. Фокус и наведение только загружают код,
// без подмены элемента под указателем. Первое нажатие открывает окно после загрузки.
export function useDeferredDialog(onOpen: () => void) {
  const [dialog, setDialog] = useState<Awaited<ReturnType<typeof load>> | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const start = () => {
    if (waiting) return;
    setWaiting(true);
    void load().then((mod) => {
      setDialog(mod);
      onOpen();
    }, () => setFailed(true)).finally(() => setWaiting(false));
  };
  const trigger = {
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': false,
    'aria-busy': waiting,
    onPointerEnter: warm,
    onFocus: warm,
    onClick: start,
  };
  return { dialog, failed, trigger };
}
