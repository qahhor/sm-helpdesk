'use client';

import { useEffect } from 'react';
import { HINTS_FOLDED_COOKIE } from '@/ui/shell/client/nav-config';

const YEAR_SEC = 365 * 24 * 60 * 60;

/**
 * Отметка устройства "подсказки первого входа уже показаны" (план U1, решение 4; решение 0302): со следующего открытия
 * главной они свёрнуты в одну строку. Ничего не рисует; запись только на устройстве, на сервер не уходит ничего, кроме
 * самой куки.
 */
export function HintsSeen() {
  useEffect(() => {
    const https = window.location.protocol === 'https:';
    document.cookie = `${HINTS_FOLDED_COOKIE}=1; path=/; max-age=${YEAR_SEC}; samesite=lax${https ? '; secure' : ''}`;
  }, []);
  return null;
}
