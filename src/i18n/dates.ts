import 'server-only';
import { cookies } from 'next/headers';
import { getLocale, getNow } from 'next-intl/server';
import { getEnv } from '@/env';
import {
  formatCalendar,
  formatDate,
  formatDateRange,
  formatDateTime,
  formatMonth,
  formatRelative,
  formatTime,
  formatWeekday,
} from './format';
import { DEFAULT_LOCALE, isLocale, type Locale, TIME_ZONE } from './locales';
import { clientTimeZone, timeZoneCookieName } from './time-zone';

// Даты на страницах сервера (решение 0194): язык и момент запроса, пояс портала. Страница пишет
//   const d = await getDates();  d.dateTime(row.createdOn)
// Страницы кабинета клиента пишут getClientDates(): пояс устройства из куки hub_tz (веха CA, FR-I18N-08; решения 0310,
// ответ 2, и 0313). Рабочее место, открытая справка и письма остаются по Ташкенту: getDates() куку не читает.
// Срок обращения передаёт пояс календаря поддержки вторым аргументом (FR-SLA-08): его пояс клиента не меняет.

type When = Date | string;
const at = (w: When): Date => (w instanceof Date ? w : new Date(w));

export type Dates = Awaited<ReturnType<typeof getDates>>;

export async function getDates() {
  return datesIn(TIME_ZONE);
}

/**
 * Пояс из куки hub_tz, если он прошёл проверку (src/i18n/time-zone.ts), иначе null. На https считается только кука с
 * приставкой __Host-: обычную могла поставить соседняя подобласть. Оболочка кабинета передаёт значение компоненту
 * TimeZoneCookie, чтобы он не писал куку заново.
 */
export async function storedClientTimeZone(): Promise<string | null> {
  const raw = (await cookies()).get(timeZoneCookieName(getEnv().HUB_URL.startsWith('https:')))?.value;
  if (raw === undefined) return null;
  const zone = clientTimeZone(raw);
  return zone === TIME_ZONE && raw !== TIME_ZONE ? null : zone;
}

/** Даты кабинета клиента: пояс устройства из куки, без куки Ташкент. Только группа маршрутов (portal). */
export async function getClientDates() {
  return datesIn((await storedClientTimeZone()) ?? TIME_ZONE);
}

async function datesIn(timeZone: string) {
  const requested = await getLocale();
  const locale: Locale = isLocale(requested) ? requested : DEFAULT_LOCALE;
  const now = await getNow();
  return {
    locale,
    now,
    timeZone,
    date: (w: When, tz: string = timeZone) => formatDate(at(w), locale, tz),
    dateTime: (w: When, tz: string = timeZone) => formatDateTime(at(w), locale, tz),
    time: (w: When, tz: string = timeZone) => formatTime(at(w), locale, tz),
    calendar: (w: When, tz: string = timeZone) => formatCalendar(at(w), locale, now, tz),
    relative: (w: When, tz: string = timeZone) => formatRelative(at(w), locale, now, tz),
    range: (start: When, end: When, opts: { time?: boolean; timeZone?: string } = {}) =>
      formatDateRange(at(start), at(end), locale, { timeZone, ...opts }),
    month: (w: When, tz: string = timeZone) => formatMonth(at(w), locale, tz),
    weekday: (w: When, tz: string = timeZone) => formatWeekday(at(w), locale, tz),
  };
}
