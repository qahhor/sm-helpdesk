'use client';

import { useEffect } from 'react';
import { announceNoticesRead } from '@/ui/shell/notices-read';
import { markTicketNoticesReadAction } from './actions';

/**
 * Обращение показано клиенту: его уведомления об этом обращении прочитаны (план HDN1, часть Б). Отметку ставит браузер
 * после показа, а не чтение страницы на сервере: предзагрузка ссылки уведомление прочитанным не делает (как SeenMark
 * на рабочем месте, аудит 23.11.2026, находка A5). На экране ничего не рисует.
 */
export function NoticesRead({ number }: { number: number }) {
  useEffect(() => {
    // Не начинаем серверное действие в той же задаче, в которой подключается форма ответа.
    const timer = window.setTimeout(() => {
      void markTicketNoticesReadAction(number)
        .then((cleared) => {
          if (cleared > 0) announceNoticesRead();
        })
        .catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [number]);
  return null;
}
