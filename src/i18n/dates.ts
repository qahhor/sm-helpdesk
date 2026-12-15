import 'server-only';
import { cookies, headers } from 'next/headers';
import { getLocale, getNow } from 'next-intl/server';
import { getEnv } from '@/env';
import {
  dayNumber,
  formatCalendar,
  formatDate,
  formatDateRange,
  formatDateTime,
  formatMonth,
  formatRelative,
  formatTime,
  formatWeekday,
} from './format';
import { DEFAULT_LOCALE, isLocale, LOCALES, type Locale, TIME_ZONE } from './locales';
import { clientTimeZone, timeZoneCookieName } from './time-zone';

// Даты на страницах сервера (решение 0194): язык и момент запроса, пояс. Страница рабочего места пишет
//   const d = await getDates();  d.dateTime(row.createdOn)
// getDates() только для рабочего места: пояс календаря поддержки, в котором считаются сроки (аудит 06.12.2026, С8; план
// UX7, ответ владельца А). Пока пояс календаря Ташкент, для сотрудников ничего не меняется. Куку пояса не читает. Вне
// рабочего места getDates() даёт TIME_ZONE.
// Страницы кабинета клиента пишут getClientDates(): пояс устройства из куки hub_tz (веха CA, FR-I18N-08; решения 0310,
// ответ 2, и 0313). Открытая справка и письма остаются по Ташкенту (TIME_ZONE).
// Срок обращения передаёт пояс календаря поддержки вторым аргументом (FR-SLA-08): его пояс клиента не меняет.

type When = Date | string;
const at = (w: When): Date => (w instanceof Date ? w : new Date(w));

export type Dates = Awaited<ReturnType<typeof getDates>>;

const STAFF_PATH = new RegExp(`^/(?:${LOCALES.join('|')})/agent(?:[/?]|$)`);

/** Путь рабочего места сотрудника: /{язык}/agent и всё под ним. */
export function isStaffPath(path: string): boolean {
  return STAFF_PATH.test(path);
}

/** Путь запроса из заголовка прокси x-hub-path (значение от клиента прокси затирает); вне запроса пустая строка. */
async function requestPath(): Promise<string> {
  try {
    return (await headers()).get('x-hub-path') ?? '';
  } catch {
    return '';
  }
}

/**
 * Пояс рабочего места: пояс календаря поддержки (настройки "Сроки и рабочее время"). Сроки и календарь читаются один раз
 * за запрос (loadSlaConfigForRequest, решение 0319). Имя пояса проверяется, как у куки клиента: неизвестное даёт TIME_ZONE.
 * Вне рабочего места (кабинет, открытые страницы, задачи и тесты без запроса) TIME_ZONE без чтения сессии и базы:
 * модули входа и настроек подключаются только для пути рабочего места.
 */
export async function staffTimeZone(): Promise<string> {
  if (!isStaffPath(await requestPath())) return TIME_ZONE;
  const [{ requireStaffActor }, { loadSlaConfigForRequest }] = await Promise.all([import('@/modules/hdu/api'), import('@/modules/hdr/api')]);
  const staff = await requireStaffActor();
  return clientTimeZone((await loadSlaConfigForRequest(staff.actor)).calendar.timeZone);
}

export async function getDates() {
  return datesIn(await staffTimeZone());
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
    /** Дней от сегодня в поясе страницы: 0 сегодня, -1 вчера (деление списка уведомлений по дням, план HDN1). */
    dayOffset: (w: When, tz: string = timeZone) => dayNumber(at(w), tz) - dayNumber(now, tz),
  };
}
