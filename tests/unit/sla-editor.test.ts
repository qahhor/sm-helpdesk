import { expect, test } from 'vitest';
import { addException, copyWorkdays, readWeek, weekSummary } from '@/app/[locale]/(agent)/agent/settings/sla/editor';

const week = readWeek({ 0: null, 1: ['08:30', '17:00'], 2: ['09:00', '13:15'], 3: null, 4: null, 5: null, 6: ['10:00', '12:00'] });

test('копирование с понедельника не включает выходные и не меняет субботу', () => {
  expect(weekSummary(week)).toEqual({ count: 3, minutes: 885, invalid: false });
  const next = copyWorkdays(week);
  expect(weekSummary(next)).toEqual({ count: 3, minutes: 1140, invalid: false });
  expect(next.find((d) => d.day === 6)?.from).toBe('10:00');
  expect(week.find((d) => d.day === 2)?.from).toBe('09:00');
  expect(weekSummary(week.map((d) => ({ ...d, on: false }))).invalid).toBe(true);
  expect(weekSummary(week.map((d) => ({ ...d, to: d.from }))).invalid).toBe(true);
});

test('ручной ввод и массовый список проверяются вместе, конфликт не перезаписывает дату', () => {
  const day = { date: '2027-03-07', name: 'Перенос', special: true, from: '09:00', to: '16:30' };
  const before = '21.03.2027 Навруз';
  const result = addException(before, 2027, day);
  expect(result).toEqual({ text: before + '\n2027-03-07 09:00-16:30 Перенос' });
  expect(addException(before, 2027, { ...day, date: '2027-03-21' })).toEqual({ error: 'duplicate' });
  expect(addException('xxx', 2027, day)).toEqual({ error: 'list' });
  expect(addException('', 2027, { ...day, name: 'День, 2027-03-08' })).toEqual({ error: 'name' });
  expect(addException('', 2027, { ...day, from: '17:00' })).toEqual({ error: 'hours' });
  expect(addException('', 2026, day)).toEqual({ error: 'date' });
});
