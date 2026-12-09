import { expect, test } from 'vitest';
import { addWorkingDays, followUpDueDate, localDate, type WorkDays } from '@/modules/hdk/freshness';
import { FOLLOW_UP_WORKING_DAYS, REVIEW_PERIOD_DAYS_DEFAULT, VERIFY_ESCALATION_DAYS } from '@/modules/hdk/pref';

// Веха K2, задача 5 (решение 0213): сроки последующей проверки по рабочему календарю и константы, подтверждённые
// владельцем (решение 0220, пункт 7).

const WEEK: WorkDays = {
  timeZone: 'Asia/Tashkent',
  week: { 0: null, 1: ['08:00', '20:00'], 2: ['08:00', '20:00'], 3: ['08:00', '20:00'], 4: ['08:00', '20:00'], 5: ['08:00', '20:00'], 6: null },
  holidays: [],
};

test('working days skip weekends and holidays', () => {
  // Пятница 27.11.2026: три рабочих дня это среда 02.12.
  expect(addWorkingDays('2026-11-27', 3, WEEK)).toBe('2026-12-02');
  // Понедельник: четверг.
  expect(addWorkingDays('2026-11-30', 3, WEEK)).toBe('2026-12-03');
  // Праздник во вторник сдвигает срок на день.
  expect(addWorkingDays('2026-11-30', 3, { ...WEEK, holidays: ['2026-12-01'] })).toBe('2026-12-04');
  // Календарь без рабочих дней: календарные дни, а не бесконечный цикл.
  expect(addWorkingDays('2026-11-30', 3, { ...WEEK, week: { 0: null, 1: null, 2: null, 3: null, 4: null, 5: null, 6: null } })).toBe('2026-12-03');
});

test('перенос: особый день в выходной считается рабочим, праздник сильнее особого дня (решение 0316)', () => {
  // Пятница 27.11.2026, суббота 28.11 объявлена рабочей: три рабочих дня это вторник 01.12.
  expect(addWorkingDays('2026-11-27', 3, { ...WEEK, specialDays: { '2026-11-28': ['09:00', '14:00'] } })).toBe('2026-12-01');
  expect(addWorkingDays('2026-11-27', 3, { ...WEEK, holidays: ['2026-11-28'], specialDays: { '2026-11-28': ['09:00', '14:00'] } })).toBe('2026-12-02');
});

test('follow-up due date counts from the local day of publication', () => {
  // 23:30 по UTC в четверг это уже пятница в Ташкенте.
  expect(localDate(new Date('2026-11-26T23:30:00Z'), 'Asia/Tashkent')).toBe('2026-11-27');
  expect(followUpDueDate(new Date('2026-11-26T23:30:00Z'), FOLLOW_UP_WORKING_DAYS, WEEK)).toBe('2026-12-02');
});

test('terms waiting for the owner are kept in one place', () => {
  expect({ FOLLOW_UP_WORKING_DAYS, REVIEW_PERIOD_DAYS_DEFAULT, VERIFY_ESCALATION_DAYS }).toEqual({ FOLLOW_UP_WORKING_DAYS: 3, REVIEW_PERIOD_DAYS_DEFAULT: 180, VERIFY_ESCALATION_DAYS: 14 });
});
