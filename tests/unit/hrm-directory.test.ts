import { expect, test } from 'vitest';
import { criteria, directory, hrmHref, weekOf } from '@/app/[locale]/(agent)/agent/settings/hrm/directory';

const staff = [
  { name: 'Азиз', email: 'first@example.test', role: 'admin', userId: '1', employeeId: 915170 },
  { name: 'Азиз', email: 'second@example.test', role: 'care', userId: '2', employeeId: null },
];
const view = (query: Record<string, string>) => directory(staff, criteria(query), (role) => role === 'admin' ? 'Администратор' : 'Забота');

test('поиск по человеку, почте, роли и номеру, счётчики до отбора привязки', () => {
  expect(view({ filter: 'free', find: 'азиз' })).toEqual({ counts: { all: 2, linked: 1, free: 1 }, visible: [staff[1]] });
  expect(view({ find: 'азиз 915170' }).visible).toEqual([staff[0]]);
  expect(view({ find: 'second@example.test' }).visible).toEqual([staff[1]]);
  expect(view({ find: 'администратор' }).visible).toEqual([staff[0]]);
  expect(view({ tab: 'week', filter: 'free' }).visible).toEqual([staff[0]]);
  expect(view({ tab: 'kpi', find: 'second' }).visible).toEqual([]);
});

test('ссылка сохраняет только применимые фильтры, без подмены результата проверки', () => {
  expect(hrmHref(criteria({ find: 'a+b', week: '-12', tab: 'week', filter: 'free', check: 'ok' })))
    .toBe('/agent/settings/hrm?tab=week&week=-12&find=a%2Bb');
  expect(hrmHref(criteria({ tab: 'invalid', week: '9', filter: 'ok', done: 'linked' }))).toBe('/agent/settings/hrm');
});

test('неделя начинается в понедельник по Ташкенту, включая границу года', () => {
  const now = new Date('2026-12-27T19:00:00Z');
  const week = weekOf(now, 0);
  expect(week[0]).toMatchObject({ day: '2026-12-28', today: true });
  expect(week[6]?.day).toBe('2027-01-03');
  expect(weekOf(now, 1)[0]).toMatchObject({ day: '2027-01-04', today: false });
});
