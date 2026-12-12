'use client';

import { useEffect } from 'react';
import { parseTicketNotice, TICKET_NOTICE_COOKIE } from './notice-cookie';

/**
 * Сколько показанный итог переживает перечитывание страницы. Сигнал живого обновления (клиент написал, фоновая
 * задача поменяла обращение, эхо своего же действия) приходит и через секунду после итога: если снять cookie сразу,
 * такое перечитывание убирает "Обращение у вас", не дав его прочесть (RD1 А5, решение 0402).
 */
export const NOTICE_KEEP_MS = 10_000;

function clearIfOwn(id: string) {
  const raw = document.cookie
    .split('; ')
    .find((part) => part.startsWith(`${TICKET_NOTICE_COOKIE}=`))
    ?.slice(TICKET_NOTICE_COOKIE.length + 1);
  // Cookie уже записал следующий итог: его не трогаем, он снимется своим показом.
  const current = parseTicketNotice(raw ? decodeURIComponent(raw) : undefined);
  if (current && current.id !== id) return;
  document.cookie = `${TICKET_NOTICE_COOKIE}=; path=${window.location.pathname}; max-age=0; samesite=lax`;
}

/**
 * Показанный итог действия больше не нужен: браузер снимает cookie этой страницы (план UX8, решение П4), чтобы
 * возврат на страницу и перечитывание позже NOTICE_KEEP_MS не показали итог второй раз. Перечитывание раньше этого
 * срока показывает тот же итог с той же отметкой: сообщение не пересоздаётся и фокус не забирает.
 */
export function NoticeCookieClear({ id }: { id: string }) {
  useEffect(() => {
    const clear = () => clearIfOwn(id);
    const timer = window.setTimeout(clear, NOTICE_KEEP_MS);
    // Уход полной загрузкой другой страницы эффект не снимает: cookie снимается при скрытии страницы.
    window.addEventListener('pagehide', clear);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', clear);
      clear();
    };
  }, [id]);
  return null;
}
