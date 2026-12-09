// Модуль hdk: сроки актуальности и последующей проверки (веха K2, задача 5; KB-21, KB-44, SK7; решения 16, 17 плана
// K2, решение 0213). Чистые функции без базы: даты в виде YYYY-MM-DD в часовом поясе календаря.

/**
 * Рабочий календарь: дни недели (0 воскресенье) с графиком или null, праздники YYYY-MM-DD, особые дни YYYY-MM-DD с
 * часами работы (решение 0316: перенос выходного делает день рабочим).
 */
export type WorkDays = { timeZone: string; week: Record<0 | 1 | 2 | 3 | 4 | 5 | 6, unknown>; holidays: readonly string[]; specialDays?: Readonly<Record<string, unknown>> };

const DAY_MS = 24 * 60 * 60_000;

/** Календарная дата момента в часовом поясе: YYYY-MM-DD. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** Дата плюс days календарных дней. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function isWorkday(date: string, cal: WorkDays): boolean {
  if (cal.holidays.includes(date)) return false;
  if (cal.specialDays && date in cal.specialDays) return true;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6;
  return cal.week[weekday] !== null && cal.week[weekday] !== undefined;
}

/**
 * Через сколько рабочих дней: дата n-го рабочего дня после даты from (сама from не считается). Календарь без рабочих
 * дней: дальше года не ищется, срок равен from плюс n календарных дней (ошибка настройки, а не бесконечный цикл).
 */
export function addWorkingDays(from: string, n: number, cal: WorkDays): string {
  let date = from;
  let left = n;
  for (let i = 0; i < 366 && left > 0; i++) {
    date = addDays(date, 1);
    if (isWorkday(date, cal)) left -= 1;
  }
  return left > 0 ? addDays(from, n) : date;
}

/** Срок последующей проверки срочной правки: дата через n рабочих дней после дня публикации. */
export function followUpDueDate(publishedOn: Date, n: number, cal: WorkDays): string {
  return addWorkingDays(localDate(publishedOn, cal.timeZone), n, cal);
}
