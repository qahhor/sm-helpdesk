import { TIME_ZONE } from '@/i18n/locales';

// Поле даты и времени (input type="datetime-local") у объявлений и сбоя (план HDP1, часть А, К2): время поддержки,
// Ташкент, одной функцией на показ и одной на чтение. Ташкент без перехода на летнее время, смещение постоянно.

const SUPPORT_OFFSET = '+05:00';
const INPUT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Момент в значение поля временем поддержки; null даёт пустое поле. */
export function toSupportInput(date: Date | null): string {
  if (!date) return '';
  const p = Object.fromEntries(parts.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Значение поля в момент со смещением поддержки; пустое даёт null, другой вид проверит схема Zod. */
export function fromSupportInput(value: string): string | null {
  if (value === '') return null;
  return INPUT.test(value) ? `${value}:00${SUPPORT_OFFSET}` : value;
}
