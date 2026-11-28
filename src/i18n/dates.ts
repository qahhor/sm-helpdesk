import 'server-only';
import { getLocale, getNow } from 'next-intl/server';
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

// Даты на страницах сервера (решение 0194): язык и момент запроса, пояс портала. Страница пишет
//   const d = await getDates();  d.dateTime(row.createdOn)
// Будущий выбор пояса пользователем (FR-I18N-08) правит только эту функцию и src/i18n/request.ts.
// Срок обращения передаёт пояс календаря поддержки вторым аргументом (FR-SLA-08).

type When = Date | string;
const at = (w: When): Date => (w instanceof Date ? w : new Date(w));

export type Dates = Awaited<ReturnType<typeof getDates>>;

export async function getDates() {
  const requested = await getLocale();
  const locale: Locale = isLocale(requested) ? requested : DEFAULT_LOCALE;
  const now = await getNow();
  const timeZone = TIME_ZONE;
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
