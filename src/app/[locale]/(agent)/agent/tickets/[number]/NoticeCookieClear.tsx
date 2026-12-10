'use client';

import { useEffect } from 'react';
import { TICKET_NOTICE_COOKIE } from './notice-cookie';

/**
 * Показанный итог действия больше не нужен: браузер снимает cookie этой страницы (план UX8, решение П4), чтобы
 * следующее перечитывание страницы (живые обновления, возврат) не показало итог второй раз.
 */
export function NoticeCookieClear({ id }: { id: string }) {
  useEffect(() => {
    document.cookie = `${TICKET_NOTICE_COOKIE}=; path=${window.location.pathname}; max-age=0; samesite=lax`;
  }, [id]);
  return null;
}
