'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';
import { TIME_ZONE } from '@/i18n/locales';
import { deviceTimeZone, timeZoneCookieLine, timeZoneCookieName } from '@/i18n/time-zone';

// Часовой пояс устройства клиента (веха CA, поток В; FR-I18N-08, решения 0310 ответ 2 и 0313).

/** Страница обновлялась после записи куки: второй раз за открытие вкладки не обновляется (кука могла не записаться). */
let refreshed = false;

/**
 * Оболочка кабинета клиента: один раз пишет куку hub_tz с поясом устройства. Ничего не рисует, встроенного скрипта нет.
 * stored: пояс, который сервер прочитал из куки и по которому нарисовал страницу (null: куки не было или она негодна).
 * Пояс устройства другой: кука пишется, и если страница нарисована не в нём, она обновляется один раз, чтобы даты
 * первого захода уже стояли в поясе клиента. Браузер не принял куку: обновления нет, даты остаются по Ташкенту.
 */
export function TimeZoneCookie({ stored }: { stored: string | null }) {
  const router = useRouter();
  useEffect(() => {
    // Первое обращение к Intl может загрузить данные часовых поясов. Выполняем его
    // отдельной задачей, чтобы не задержать обработку первого нажатия на странице.
    const timer = window.setTimeout(() => {
      const device = deviceTimeZone();
      if (!device || device === stored) return;
      const https = window.location.protocol === 'https:';
      document.cookie = timeZoneCookieLine(device, https);
      const saved = document.cookie.split('; ').includes(`${timeZoneCookieName(https)}=${device}`);
      if (saved && device !== (stored ?? TIME_ZONE) && !refreshed) {
        refreshed = true;
        router.refresh();
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [stored, router]);
  return null;
}

const noSubscribe = () => () => {};

/**
 * Пояс устройства для виджета: страница виджета во фрейме чужого сайта куки не получает (прокси снимает заголовок
 * Cookie, браузер не хранит куки третьей стороны), поэтому пояс берётся прямо в браузере. При отрисовке на сервере и
 * при сверке разметки Ташкент, сразу после неё пояс устройства.
 */
export function useDeviceTimeZone(): string {
  return useSyncExternalStore(noSubscribe, () => deviceTimeZone() ?? TIME_ZONE, () => TIME_ZONE);
}
