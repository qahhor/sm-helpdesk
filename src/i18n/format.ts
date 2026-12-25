import { FORMAT_LOCALES, type Locale, TIME_ZONE } from './locales';

// Даты и числа по правилам языка (FR-I18N-07, FR-I18N-08). Единственное место портала, где даты превращаются в текст
// (решение 0194, проверка scripts/checks/date-format.mjs). Модуль чистый: его берут сервер, клиентские компоненты,
// виджет и письма. Страницы сервера берут те же функции через getDates() (src/i18n/dates.ts).
//
// Часовой пояс задаётся явно: сервер и браузер должны показать одно и то же. Часы всегда 24-часовые.
// Цифры даты берутся из FORMAT_LOCALES (узбекский пишет как русский: 10.11.2026), слова дней, месяцев и
// относительного времени из языка интерфейса (bugun, noyabr, dushanba).
// Intl.DateTimeFormat.formatRange не используется: ICU ставит между датами U+2013, а он в портале запрещён (8.13).

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Дата: 11.11.2026 для русского и узбекского, 11 Nov 2026 для английского. */
export function formatDate(d: Date, locale: Locale, timeZone: string = TIME_ZONE): string {
  const { date } = FORMAT_LOCALES[locale];
  const numeric = date === 'ru-RU';
  const formatter = new Intl.DateTimeFormat(date, {
    day: numeric ? '2-digit' : 'numeric',
    month: numeric ? '2-digit' : 'short',
    year: 'numeric',
    timeZone,
  });
  if (numeric) return formatter.format(d);
  // ICU en-GB пишет сентябрь четырьмя буквами ("Sept"), остальные месяцы тремя: вид 0188 один для всех, "6 Sep 2026".
  return formatter
    .formatToParts(d)
    .map((part) => (part.type === 'month' ? part.value.slice(0, 3) : part.value))
    .join('');
}

/**
 * Время: 16:30. Пишется только рядом со словом дня ("сегодня, 16:30", "в понедельник после 08:00"). С секундами
 * (16:30:05) только отметка сохранения редактора: два сохранения одной минуты должны различаться.
 */
export function formatTime(d: Date, locale: Locale, timeZone: string = TIME_ZONE, { seconds = false }: { seconds?: boolean } = {}): string {
  return new Intl.DateTimeFormat(FORMAT_LOCALES[locale].date, {
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
    hourCycle: 'h23',
    timeZone,
  }).format(d);
}

/** Дата и время: 11.11.2026, 00:30. Часы всегда в 24-часовой записи. */
export function formatDateTime(d: Date, locale: Locale, timeZone: string = TIME_ZONE): string {
  return `${formatDate(d, locale, timeZone)}, ${formatTime(d, locale, timeZone)}`;
}

/** Номер дня по календарю пояса: разность двух номеров равна разности дней на стенных часах. */
export function dayNumber(d: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone })
    .formatToParts(d)
    .reduce<Record<string, number>>((acc, p) => (p.type === 'literal' ? acc : { ...acc, [p.type]: Number(p.value) }), {});
  return Math.round(Date.UTC(parts.year, parts.month - 1, parts.day) / DAY);
}

/**
 * Ближняя дата: "сегодня, 16:30", "вчера, 09:10", "завтра, 09:00"; остальные дни как formatDateTime.
 * "Сегодня" считается по поясу timeZone, а не по поясу сервера.
 */
export function formatCalendar(d: Date, locale: Locale, now: Date, timeZone: string = TIME_ZONE): string {
  const days = dayNumber(d, timeZone) - dayNumber(now, timeZone);
  if (days < -1 || days > 1) return formatDateTime(d, locale, timeZone);
  const word = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
  return `${word}, ${formatTime(d, locale, timeZone)}`;
}

/**
 * Относительное время прошлого: "сейчас" (до минуты), "5 минут назад" (до часа), "3 часа назад" (до суток),
 * дальше как formatCalendar. Будущее время не пишется словами "через": больше минуты вперёд это formatCalendar.
 */
export function formatRelative(d: Date, locale: Locale, now: Date, timeZone: string = TIME_ZONE): string {
  const diff = now.getTime() - d.getTime();
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (diff < MINUTE && diff > -MINUTE) return rtf.format(0, 'second');
  if (diff > 0 && diff < HOUR) return rtf.format(-Math.floor(diff / MINUTE), 'minute');
  if (diff > 0 && diff < DAY) return rtf.format(-Math.floor(diff / HOUR), 'hour');
  return formatCalendar(d, locale, now, timeZone);
}

/**
 * Диапазон через дефис с пробелами: "10.11.2026 - 17.11.2026"; один день пишется одной датой.
 * С временем: "10.11.2026, 09:00 - 12:00" в один день, иначе "10.11.2026, 09:00 - 17.11.2026, 12:00".
 */
export function formatDateRange(
  start: Date,
  end: Date,
  locale: Locale,
  { time = false, timeZone = TIME_ZONE }: { time?: boolean; timeZone?: string } = {},
): string {
  const sameDay = dayNumber(start, timeZone) === dayNumber(end, timeZone);
  if (!time) {
    const from = formatDate(start, locale, timeZone);
    return sameDay ? from : `${from} - ${formatDate(end, locale, timeZone)}`;
  }
  const from = formatDateTime(start, locale, timeZone);
  const to = sameDay ? formatTime(end, locale, timeZone) : formatDateTime(end, locale, timeZone);
  return `${from} - ${to}`;
}

/** Месяц с годом: "ноябрь 2026", "noyabr 2026", "November 2026" (без "г." и запятой, которые ставит ICU). */
export function formatMonth(d: Date, locale: Locale, timeZone: string = TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone }).formatToParts(d);
  const month = parts.find((p) => p.type === 'month')?.value ?? '';
  const year = parts.find((p) => p.type === 'year')?.value ?? '';
  return `${month} ${year}`;
}

/** День недели: "понедельник", "dushanba", "Monday". */
export function formatWeekday(d: Date, locale: Locale, timeZone: string = TIME_ZONE): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone }).format(d);
}

/** Число с разрядами: 1 250 000 (неразрывный пробел) или 1,250,000. */
export function formatNumber(n: number, locale: Locale): string {
  return new Intl.NumberFormat(FORMAT_LOCALES[locale].number, { useGrouping: 'always' }).format(n);
}

/** Число или точная строка суммы из базы: строку Intl форматирует без потери знаков. */
export type NumberInput = Parameters<Intl.NumberFormat['format']>[0];

/** Дробное число (сумма из базы приходит точной строкой): min и max задают число знаков после запятой (сумма 2 и 2, показатель модели до 4). */
export function formatDecimal(n: NumberInput, locale: Locale, { min = 0, max }: { min?: number; max: number }): string {
  return new Intl.NumberFormat(FORMAT_LOCALES[locale].number, { minimumFractionDigits: min, maximumFractionDigits: max }).format(n);
}

/** Доля от 0 до 1 процентом: 12,5 % или 12.5%. Знак ставится по языку интерфейса, как у format.number next-intl. */
export function formatPercent(share: number, locale: Locale, digits = 1): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: digits }).format(share);
}

const KB = 1024;
const MB = KB * KB;

/** Размер файла: 512 Б, 1,5 кБ, 5 МБ. Единица словом языка интерфейса. */
export function formatFileSize(bytes: number, locale: Locale): string {
  const [unit, size] = bytes >= MB ? ['megabyte', MB] : bytes >= KB ? ['kilobyte', KB] : ['byte', 1];
  return new Intl.NumberFormat(locale, { style: 'unit', unit: unit as string, maximumFractionDigits: 1 }).format(bytes / (size as number));
}
