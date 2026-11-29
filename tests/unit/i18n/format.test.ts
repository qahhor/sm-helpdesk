import { expect, test } from 'vitest';
import {
  formatCalendar,
  formatDate,
  formatDateRange,
  formatDateTime,
  formatMonth,
  formatNumber,
  formatRelative,
  formatTime,
  formatWeekday,
} from '@/i18n/format';

// В Ташкенте в этот момент уже 11.11.2026, 00:30.
const d = new Date('2026-11-10T19:30:00Z');
const NBSP = String.fromCharCode(0xa0);

test('даты считаются по часовому поясу Asia/Tashkent (FR-I18N-08)', () => {
  expect(formatDate(d, 'ru')).toBe('11.11.2026');
  expect(formatDate(d, 'uz')).toBe('11.11.2026');
  expect(formatDate(d, 'en')).toBe('11 Nov 2026');
  expect(formatDateTime(d, 'ru')).toBe('11.11.2026, 00:30');
  expect(formatDateTime(d, 'uz')).toBe('11.11.2026, 00:30');
  expect(formatDateTime(d, 'en')).toBe('11 Nov 2026, 00:30');
  expect(formatDate(d, 'ru', 'UTC')).toBe('10.11.2026');
});

test('числа: разряды по правилам языка', () => {
  expect(formatNumber(1250000, 'ru')).toBe(`1${NBSP}250${NBSP}000`);
  expect(formatNumber(1250000, 'uz')).toBe(`1${NBSP}250${NBSP}000`);
  expect(formatNumber(1250000, 'en')).toBe('1,250,000');
});

test('четырёхзначное число тоже делится на разряды', () => {
  expect(formatNumber(1500, 'ru')).toBe(`1${NBSP}500`);
  expect(formatNumber(999, 'ru')).toBe('999');
});

// Единый формат дат волны W10-ux (решение 0194).
const NNBSP = String.fromCharCode(0x202f);
const EN_DASH = String.fromCharCode(0x2013);
const EM_DASH = String.fromCharCode(0x2014);
// Полночь по Ташкенту: 10.11.2026, 00:00 (в UTC ещё 09.11.2026, 19:00).
const midnight = new Date('2026-11-09T19:00:00Z');

test('date, dateTime, time for ru, uz, en at Tashkent midnight', () => {
  expect(formatDate(midnight, 'ru')).toBe('10.11.2026');
  expect(formatDate(midnight, 'uz')).toBe('10.11.2026');
  expect(formatDate(midnight, 'en')).toBe('10 Nov 2026');
  expect(formatDateTime(midnight, 'ru')).toBe('10.11.2026, 00:00');
  expect(formatDateTime(midnight, 'en')).toBe('10 Nov 2026, 00:00');
  expect(formatTime(midnight, 'ru')).toBe('00:00');
  expect(formatTime(new Date('2026-11-10T11:30:00Z'), 'uz')).toBe('16:30');
  expect(formatTime(new Date('2026-11-10T11:30:00Z'), 'en')).toBe('16:30');
});

test('calendar says today, yesterday, tomorrow by the given time zone, not UTC', () => {
  // 10.11.2026, 00:10 по Ташкенту; в UTC ещё 09.11.
  const now = new Date('2026-11-09T19:10:00Z');
  expect(formatCalendar(new Date('2026-11-10T11:30:00Z'), 'ru', now)).toBe('сегодня, 16:30');
  expect(formatCalendar(new Date('2026-11-09T18:50:00Z'), 'ru', now)).toBe('вчера, 23:50');
  expect(formatCalendar(new Date('2026-11-11T04:00:00Z'), 'ru', now)).toBe('завтра, 09:00');
  expect(formatCalendar(new Date('2026-11-10T11:30:00Z'), 'uz', now)).toBe('bugun, 16:30');
  expect(formatCalendar(new Date('2026-11-09T18:50:00Z'), 'uz', now)).toBe('kecha, 23:50');
  expect(formatCalendar(new Date('2026-11-11T04:00:00Z'), 'uz', now)).toBe('ertaga, 09:00');
  expect(formatCalendar(new Date('2026-11-10T11:30:00Z'), 'en', now)).toBe('today, 16:30');
  // В UTC тот же момент "сегодня" для 09.11.
  expect(formatCalendar(new Date('2026-11-09T18:50:00Z'), 'en', now, 'UTC')).toBe('today, 18:50');
});

test('calendar falls back to dateTime after tomorrow and before yesterday', () => {
  const now = new Date('2026-11-10T06:00:00Z');
  expect(formatCalendar(new Date('2026-11-12T06:00:00Z'), 'ru', now)).toBe('12.11.2026, 11:00');
  expect(formatCalendar(new Date('2026-11-08T06:00:00Z'), 'en', now)).toBe('8 Nov 2026, 11:00');
});

test('relative: now under a minute, minutes under an hour, hours under a day, then calendar', () => {
  const now = new Date('2026-11-10T11:30:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);
  expect(formatRelative(ago(5_000), 'ru', now)).toBe('сейчас');
  expect(formatRelative(ago(5_000), 'uz', now)).toBe('hozir');
  expect(formatRelative(ago(5_000), 'en', now)).toBe('now');
  expect(formatRelative(ago(5 * 60_000), 'ru', now)).toBe('5 минут назад');
  expect(formatRelative(ago(5 * 60_000), 'uz', now)).toBe('5 daqiqa oldin');
  expect(formatRelative(ago(3 * 3_600_000), 'ru', now)).toBe('3 часа назад');
  expect(formatRelative(ago(3 * 3_600_000), 'en', now)).toBe('3 hours ago');
  expect(formatRelative(ago(25 * 3_600_000), 'ru', now)).toBe('вчера, 15:30');
  expect(formatRelative(ago(72 * 3_600_000), 'ru', now)).toBe('07.11.2026, 16:30');
});

test('relative never says future', () => {
  const now = new Date('2026-11-10T11:30:00Z');
  expect(formatRelative(new Date(now.getTime() + 30_000), 'ru', now)).toBe('сейчас');
  expect(formatRelative(new Date(now.getTime() + 5 * 60_000), 'en', now)).toBe('today, 16:35');
  expect(formatRelative(new Date(now.getTime() + 5 * 3_600_000), 'ru', now)).toBe('сегодня, 21:30');
});

test('range uses hyphen with spaces, one day keeps one date', () => {
  const a = new Date('2026-11-10T04:00:00Z');
  const b = new Date('2026-11-17T07:00:00Z');
  expect(formatDateRange(a, b, 'ru')).toBe('10.11.2026 - 17.11.2026');
  expect(formatDateRange(a, b, 'en')).toBe('10 Nov 2026 - 17 Nov 2026');
  expect(formatDateRange(a, new Date('2026-11-10T07:00:00Z'), 'ru')).toBe('10.11.2026');
  expect(formatDateRange(a, new Date('2026-11-10T07:00:00Z'), 'ru', { time: true })).toBe('10.11.2026, 09:00 - 12:00');
  expect(formatDateRange(a, b, 'uz', { time: true })).toBe('10.11.2026, 09:00 - 17.11.2026, 12:00');
});

test('month has no year suffix or comma in ru and uz', () => {
  const d = new Date('2026-11-10T11:30:00Z');
  expect(formatMonth(d, 'ru')).toBe('ноябрь 2026');
  expect(formatMonth(d, 'uz')).toBe('noyabr 2026');
  expect(formatMonth(d, 'en')).toBe('November 2026');
  // 30.11, 23:30 по Ташкенту уже декабрь.
  expect(formatMonth(new Date('2026-11-30T19:30:00Z'), 'ru')).toBe('декабрь 2026');
});

test('weekday in uz is Latin', () => {
  const monday = new Date('2026-11-09T04:00:00Z');
  expect(formatWeekday(monday, 'uz')).toBe('dushanba');
  expect(formatWeekday(monday, 'ru')).toBe('понедельник');
  expect(formatWeekday(monday, 'en')).toBe('Monday');
});

test('no output contains U+2013, U+2014, U+202F', () => {
  const now = new Date('2026-11-10T11:30:00Z');
  let seed = 42;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  for (let i = 0; i < 50; i++) {
    const d = new Date(now.getTime() + Math.round((rnd() - 0.5) * 2 * 400 * 86_400_000));
    const e = new Date(d.getTime() + Math.round(rnd() * 40 * 86_400_000));
    for (const l of ['ru', 'uz', 'en'] as const) {
      const out = [
        formatDate(d, l),
        formatDateTime(d, l),
        formatTime(d, l),
        formatCalendar(d, l, now),
        formatRelative(d, l, now),
        formatDateRange(d, e, l),
        formatDateRange(d, e, l, { time: true }),
        formatMonth(d, l),
        formatWeekday(d, l),
      ].join('|');
      expect(out).not.toContain(EN_DASH);
      expect(out).not.toContain(EM_DASH);
      expect(out).not.toContain(NNBSP);
    }
  }
});

test('explicit time zone overrides Tashkent', () => {
  expect(formatDateTime(midnight, 'ru', 'UTC')).toBe('09.11.2026, 19:00');
  expect(formatTime(midnight, 'ru', 'Europe/Moscow')).toBe('22:00');
  expect(formatWeekday(midnight, 'en', 'UTC')).toBe('Monday');
  expect(formatWeekday(midnight, 'en')).toBe('Tuesday');
});

test('time with seconds for the editor save mark', () => {
  const at = new Date('2026-11-10T11:30:05Z');
  expect(formatTime(at, 'ru', undefined, { seconds: true })).toBe('16:30:05');
  expect(formatTime(at, 'en', undefined, { seconds: true })).toBe('16:30:05');
});

test('English months are three letters in every month (decision 0188: 10 Nov 2026)', () => {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  months.forEach((month, index) => {
    // Полдень по Ташкенту: день не сдвигается поясом.
    const d = new Date(Date.UTC(2026, index, 6, 7, 0));
    expect(formatDate(d, 'en')).toBe(`6 ${month} 2026`);
    expect(formatDateTime(d, 'en')).toBe(`6 ${month} 2026, 12:00`);
  });
  expect(formatDateRange(new Date('2026-09-06T07:00:00Z'), new Date('2026-09-13T07:00:00Z'), 'en')).toBe('6 Sep 2026 - 13 Sep 2026');
});
