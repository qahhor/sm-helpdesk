import { expect, test } from 'vitest';
import { addWorkingDays, addWorkingMinutes, nextWorkStart, TASHKENT_DEFAULT, type WorkCalendar, workingMinutesBetween } from '@/modules/hdt/sla';

// Особые дни календаря (аудит удобства 06.12.2026, С6; план UX3, решение 0316): дата с часами работы в этот день.
// Так задаются и перенос выходного на рабочий день, и сокращённый предпраздничный день. Праздник сильнее особого дня.
// Крайние случаи сроков без тестов до UX3 (аудит, С12). Календарь: Пн-Пт 08:00-20:00, Сб 09:00-17:00, Вс выходной,
// Asia/Tashkent (UTC+5). 27.11.2026 пятница, 28.11 суббота, 29.11 воскресенье, 30.11 понедельник.

const at = (local: string) => new Date(`${local.replace(' ', 'T')}+05:00`);
const iso = (local: string) => at(local).toISOString();
const withDays = (specialDays: WorkCalendar['specialDays'], holidays: string[] = []): WorkCalendar => ({ ...TASHKENT_DEFAULT, holidays, specialDays });

test('перенос: воскресенье объявлено рабочим, срок в минутах идёт через него', () => {
  const cal = withDays({ '2026-11-29': ['09:00', '17:00'] });
  // Суббота 16:30-17:00 (30 минут), воскресенье с 09:00 ещё 30.
  expect(addWorkingMinutes(at('2026-11-28 16:30'), 60, cal).toISOString()).toBe(iso('2026-11-29 09:30'));
  expect(addWorkingMinutes(at('2026-11-28 16:30'), 60, TASHKENT_DEFAULT).toISOString()).toBe(iso('2026-11-30 08:30'));
});

test('перенос: срок в рабочих днях считает воскресенье рабочим днём', () => {
  const cal = withDays({ '2026-11-29': ['09:00', '17:00'] });
  // P3 в пятницу 15:00, два рабочих дня: суббота и рабочее воскресенье.
  expect(addWorkingDays(at('2026-11-27 15:00'), 2, cal).toISOString()).toBe(iso('2026-11-29 15:00'));
});

test('сокращённый день кончается раньше графика недели', () => {
  const cal = withDays({ '2026-11-30': ['08:00', '15:00'] });
  expect(addWorkingMinutes(at('2026-11-30 14:30'), 60, cal).toISOString()).toBe(iso('2026-12-01 08:30'));
  // Срок в рабочих днях после конца сокращённого дня уходит к его концу.
  expect(addWorkingDays(at('2026-11-27 18:00'), 2, cal).toISOString()).toBe(iso('2026-11-30 15:00'));
});

test('пауза через рабочее воскресенье считает его минуты', () => {
  const cal = withDays({ '2026-11-29': ['09:00', '17:00'] });
  // Суббота 16:00-17:00 (60), воскресенье 09:00-17:00 (480), понедельник 08:00-09:00 (60).
  expect(workingMinutesBetween(at('2026-11-28 16:00'), at('2026-11-30 09:00'), cal)).toBe(600);
});

test('"сотрудник ответит" после субботы указывает на рабочее воскресенье', () => {
  const cal = withDays({ '2026-11-29': ['10:00', '14:00'] });
  expect(nextWorkStart(at('2026-11-28 18:00'), cal)?.toISOString()).toBe(iso('2026-11-29 10:00'));
});

test('праздник сильнее особого дня', () => {
  const cal = withDays({ '2026-11-30': ['08:00', '15:00'] }, ['2026-11-30']);
  expect(addWorkingMinutes(at('2026-11-30 10:00'), 60, cal).toISOString()).toBe(iso('2026-12-01 09:00'));
});

test('без особых дней расчёт прежний', () => {
  expect(addWorkingMinutes(at('2026-11-28 16:30'), 60, withDays({})).toISOString()).toBe(iso('2026-11-30 08:30'));
  expect(addWorkingMinutes(at('2026-11-28 16:30'), 60, withDays(undefined)).toISOString()).toBe(iso('2026-11-30 08:30'));
});

// --- Крайние случаи (аудит, С12) ---

test('вечер накануне и 08:00: отсчёт с начала рабочего дня', () => {
  expect(addWorkingMinutes(at('2026-11-30 20:00'), 15, TASHKENT_DEFAULT).toISOString()).toBe(iso('2026-12-01 08:15'));
  expect(addWorkingMinutes(at('2026-12-01 07:59'), 15, TASHKENT_DEFAULT).toISOString()).toBe(iso('2026-12-01 08:15'));
  expect(addWorkingMinutes(at('2026-12-01 08:00'), 15, TASHKENT_DEFAULT).toISOString()).toBe(iso('2026-12-01 08:15'));
});

test('граница 20:00 с секундами: остаток секунд переходит на следующий день', () => {
  // До конца дня 30 секунд, минута срока: 30 секунд сегодня и 30 секунд завтра с 08:00.
  expect(addWorkingMinutes(at('2026-11-30 19:59:30'), 1, TASHKENT_DEFAULT).toISOString()).toBe(iso('2026-12-01 08:00:30'));
  expect(addWorkingMinutes(at('2026-11-30 20:00:30'), 1, TASHKENT_DEFAULT).toISOString()).toBe(iso('2026-12-01 08:01'));
});

test('праздник в день срока: срок в рабочих днях его пропускает', () => {
  // P3 в четверг 10:00, суббота 05.12 праздник: пятница первый день, понедельник второй.
  const cal = withDays({}, ['2026-12-05']);
  expect(addWorkingDays(at('2026-12-03 10:00'), 2, cal).toISOString()).toBe(iso('2026-12-07 10:00'));
});

test('смена часового пояса календаря: тот же местный график в другом поясе', () => {
  const moscow: WorkCalendar = { ...TASHKENT_DEFAULT, timeZone: 'Europe/Moscow' };
  expect(addWorkingMinutes(new Date('2026-11-24T10:00:00+03:00'), 15, moscow).toISOString()).toBe(new Date('2026-11-24T10:15:00+03:00').toISOString());
  // Пятница 19:30 по Москве это 21:30 по Ташкенту: в ташкентском календаре уже нерабочее время.
  expect(addWorkingMinutes(new Date('2026-11-27T19:30:00+03:00'), 60, moscow).toISOString()).toBe(new Date('2026-11-28T09:30:00+03:00').toISOString());
  expect(addWorkingMinutes(new Date('2026-11-27T19:30:00+03:00'), 60, TASHKENT_DEFAULT).toISOString()).toBe(iso('2026-11-28 10:00'));
});
