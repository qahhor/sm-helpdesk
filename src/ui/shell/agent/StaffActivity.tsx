'use client';

import { useEffect } from 'react';
import { SETTLE_MS, WORKSPACE_API, workspacePost } from '@/ui/agent/workspace-requests';

// Отметка действия человека в рабочем месте (план M9, задача 4, решение 8; ASVS V7.3.1). Срок бездействия 30 минут
// продлевают только открытие страницы, нажатие и ввод: таймеры, обновление очереди и счётчиков отметку не шлют.
// Отметка уходит не чаще раза в минуту. Если сессия уже закрыта сроком, страница перезагружается и ведёт на вход с
// возвратом на эту же страницу; черновик ответа хранится отдельно от сессии и остаётся на месте.
// Отметка идёт обычным запросом к /api/agent/activity, а не действием сервера: не стоит в очереди действий
// сотрудника (план IMP2, решение 3), и после паузы SETTLE_MS: нажатие, ради которого человек пришёл ("Взять себе"),
// не делит с отметкой сервер. Эффект без зависимостей: перерисовка страницы сама отметку не шлёт.

const STEP_MS = 60_000;

export function StaffActivity() {
  useEffect(() => {
    let sentAt = 0;
    let busy = false;
    let timer: number | undefined;
    const post = () => {
      timer = undefined;
      workspacePost<{ alive: boolean }>(WORKSPACE_API.activity, {})
        .then(({ alive }) => {
          if (!alive) window.location.reload();
        })
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    };
    const send = () => {
      if (busy || Date.now() - sentAt < STEP_MS) return;
      busy = true;
      sentAt = Date.now();
      timer = window.setTimeout(post, SETTLE_MS);
    };
    send();
    window.addEventListener('pointerdown', send, { passive: true });
    window.addEventListener('keydown', send);
    return () => {
      window.removeEventListener('pointerdown', send);
      window.removeEventListener('keydown', send);
      window.clearTimeout(timer);
    };
  }, []);
  return null;
}
