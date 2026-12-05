'use client';

import { useEffect } from 'react';

// Сигнал просмотра статьи открытой справки (веха K8, KB-53; план K8-2, решение 3; решение 0259, ответ 1). Страница
// отдаётся из кеша, поэтому просмотр отправляет браузер после показа: POST /api/kb/view { number, locale } без кук
// (credentials: 'omit'). Предел частоты, роботы и видимость статьи проверяет сервер; ответ не читается. Ничего не рисует.

export function ViewBeacon({ number, locale }: { number: number; locale: string }) {
  useEffect(() => {
    void fetch('/api/kb/view', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'omit',
      keepalive: true,
      body: JSON.stringify({ number, locale }),
    }).catch(() => undefined);
  }, [number, locale]);
  return null;
}
