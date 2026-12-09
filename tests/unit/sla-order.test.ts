import { expect, test } from 'vitest';
import { firstAfterResolution, policyDue, TASHKENT_DEFAULT } from '@/modules/hdt/sla';

// Проверка "первый ответ не позже решения" (аудит удобства 06.12.2026, С7; план UX3, решение 0316): оба срока от
// понедельника 08:00 по графику календаря. Равные сроки допустимы.

const at = (local: string) => new Date(`${local.replace(' ', 'T')}:00+05:00`);

test.each([
  ['P1 по умолчанию', { firstResponseMinutes: 15, resolutionMinutes: 180, resolutionDays: null, clock: 'business' as const }, false],
  ['первый ответ 4 часа, решение 3 часа', { firstResponseMinutes: 240, resolutionMinutes: 180, resolutionDays: null, clock: 'business' as const }, true],
  ['равные сроки', { firstResponseMinutes: 180, resolutionMinutes: 180, resolutionDays: null, clock: 'business' as const }, false],
  ['первый ответ 10 часов, решение 1 рабочий день', { firstResponseMinutes: 600, resolutionMinutes: null, resolutionDays: 1, clock: 'business' as const }, false],
  ['первый ответ 15 часов, решение 1 рабочий день', { firstResponseMinutes: 900, resolutionMinutes: null, resolutionDays: 1, clock: 'business' as const }, true],
  ['круглосуточно: 25 часов против 1 дня', { firstResponseMinutes: 1500, resolutionMinutes: null, resolutionDays: 1, clock: '24x7' as const }, true],
])('%s', (_name, policy, expected) => {
  expect(firstAfterResolution(policy, TASHKENT_DEFAULT)).toBe(expected);
});

test('сроки политики от момента создания: рабочее время и круглосуточно', () => {
  const business = policyDue(at('2026-11-27 19:30'), { firstResponseMinutes: 60, resolutionMinutes: null, resolutionDays: 2, clock: 'business' }, TASHKENT_DEFAULT);
  expect(business.firstResponse.toISOString()).toBe(at('2026-11-28 09:30').toISOString());
  expect(business.resolution.toISOString()).toBe(at('2026-11-30 19:30').toISOString());
  const always = policyDue(at('2026-11-27 19:30'), { firstResponseMinutes: 60, resolutionMinutes: 180, resolutionDays: null, clock: '24x7' }, TASHKENT_DEFAULT);
  expect(always.firstResponse.toISOString()).toBe(at('2026-11-27 20:30').toISOString());
  expect(always.resolution.toISOString()).toBe(at('2026-11-27 22:30').toISOString());
});
