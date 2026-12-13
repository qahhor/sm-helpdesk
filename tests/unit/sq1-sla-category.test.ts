import { expect, test } from 'vitest';
import { type SlaConfig, slaPolicyFor } from '@/modules/hdr/core/sla-config';
import { dueDates } from '@/modules/hdt/core/sla';

// Сроки SLA по категории клиента (план SQ1, шаг SQ1-4; решение 0424): срок категории заменяет общий срок приоритета,
// режим отсчёта и календарь остаются от общего; без категории или без строки категории действует общий срок.

const week = { 0: null, 1: ['09:00', '18:00'], 2: ['09:00', '18:00'], 3: ['09:00', '18:00'], 4: ['09:00', '18:00'], 5: ['09:00', '18:00'], 6: null } as SlaConfig['calendar']['week'];
const config: SlaConfig = {
  policies: {
    p1: { firstResponseMinutes: 60, resolutionMinutes: 480, resolutionDays: null, clock: '24x7' },
    p2: { firstResponseMinutes: 240, resolutionMinutes: null, resolutionDays: 2, clock: 'business' },
    p3: { firstResponseMinutes: 480, resolutionMinutes: null, resolutionDays: 5, clock: 'business' },
    p4: { firstResponseMinutes: 960, resolutionMinutes: null, resolutionDays: 10, clock: 'business' },
  },
  calendar: { timeZone: 'Asia/Tashkent', week, holidays: [], specialDays: {}, dayNames: {} },
  categories: { A: { p1: { firstResponseMinutes: 15, resolutionMinutes: 240, resolutionDays: null }, p2: { firstResponseMinutes: 60, resolutionMinutes: null, resolutionDays: 1 } } },
};

test('срок категории заменяет минуты, режим отсчёта остаётся общим', () => {
  expect(slaPolicyFor(config, 'p1', 'A')).toEqual({ firstResponseMinutes: 15, resolutionMinutes: 240, resolutionDays: null, clock: '24x7' });
  expect(slaPolicyFor(config, 'p2', 'A')).toEqual({ firstResponseMinutes: 60, resolutionMinutes: null, resolutionDays: 1, clock: 'business' });
});

test('без строки категории, без категории и без настройки категорий действует общий срок', () => {
  expect(slaPolicyFor(config, 'p3', 'A')).toBe(config.policies.p3);
  expect(slaPolicyFor(config, 'p1', 'B')).toBe(config.policies.p1);
  expect(slaPolicyFor(config, 'p1', null)).toBe(config.policies.p1);
  expect(slaPolicyFor({ ...config, categories: undefined }, 'p1', 'A')).toBe(config.policies.p1);
});

test('сроки обращения считаются по сроку категории', () => {
  const created = new Date('2026-12-14T05:00:00Z'); // понедельник 10:00 по Ташкенту
  expect(dueDates(created, 'p1', 0, config, 'A').firstResponseDueOn.toISOString()).toBe('2026-12-14T05:15:00.000Z');
  expect(dueDates(created, 'p1', 0, config, null).firstResponseDueOn.toISOString()).toBe('2026-12-14T06:00:00.000Z');
  expect(dueDates(created, 'p2', 0, config, 'A').firstResponseDueOn.toISOString()).toBe('2026-12-14T06:00:00.000Z');
});
