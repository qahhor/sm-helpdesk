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
/**
 * Отправленная форма сама уведёт со страницы: смена пароля завершает все сессии, и отметка, попавшая на этот миг, узнаёт
 * об этом раньше, чем браузер получит переход. Перезагрузка сразу перебила бы его, и сотрудник не увидел бы "Пароль
 * сохранён". Поэтому после отправки формы перезагрузка ждёт; переход на другую страницу её отменяет.
 */
const SUBMIT_QUIET_MS = 10_000;

export function StaffActivity() {
  useEffect(() => {
    let sentAt = 0;
    let submittedAt = -SUBMIT_QUIET_MS;
    let busy = false;
    let left = false;
    let timer: number | undefined;
    let reload: number | undefined;
    const onSubmit = () => {
      submittedAt = performance.now();
    };
    const post = () => {
      timer = undefined;
      workspacePost<{ alive: boolean }>(WORKSPACE_API.activity, {})
        .then(({ alive }) => {
          if (alive || left) return;
          reload = window.setTimeout(() => window.location.reload(), Math.max(0, submittedAt + SUBMIT_QUIET_MS - performance.now()));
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
    document.addEventListener('submit', onSubmit, true);
    return () => {
      left = true;
      window.removeEventListener('pointerdown', send);
      window.removeEventListener('keydown', send);
      document.removeEventListener('submit', onSubmit, true);
      window.clearTimeout(timer);
      window.clearTimeout(reload);
    };
  }, []);
  return null;
}
