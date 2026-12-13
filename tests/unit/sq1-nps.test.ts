import { describe, expect, test } from 'vitest';
import { npsDue, npsGroup, npsPostpone, npsSummary } from '@/modules/hdt/nps';

// NPS (план SQ1, шаг SQ1-1; решение 0421): группы оценок, индекс, окно опроса и откладывание.

const DAY = 86_400_000;
const now = new Date('2026-12-12T10:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * DAY);
const later = (days: number) => new Date(now.getTime() + days * DAY);

describe('группы и индекс', () => {
  test('9-10 сторонники, 7-8 нейтральные, 0-6 критики', () => {
    expect([0, 6, 7, 8, 9, 10].map(npsGroup)).toEqual(['detractor', 'detractor', 'passive', 'passive', 'promoter', 'promoter']);
  });

  test('индекс: доля сторонников минус доля критиков, целым числом', () => {
    expect(npsSummary([10, 9, 9, 8, 7, 3])).toEqual({ count: 6, promoters: 3, passives: 2, detractors: 1, index: 33, distribution: [0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 1] });
    expect(npsSummary([0, 0, 10]).index).toBe(-33);
    expect(npsSummary([10]).index).toBe(100);
  });

  test('без ответов индекса нет', () => {
    expect(npsSummary([]).index).toBeNull();
  });
});

describe('окно опроса', () => {
  test('не раньше 30 дней после вступления в организацию', () => {
    expect(npsDue({ now, memberSince: ago(29), last: null })).toBe(false);
    expect(npsDue({ now, memberSince: ago(30), last: null })).toBe(true);
  });

  test('после ответа или пропуска следующее окно через 90 дней от начала прежнего', () => {
    for (const state of ['answered', 'skipped'] as const) {
      expect(npsDue({ now, memberSince: ago(400), last: { state, createdOn: ago(89), postponeCount: 0, postponedUntil: null } })).toBe(false);
      expect(npsDue({ now, memberSince: ago(400), last: { state, createdOn: ago(90), postponeCount: 0, postponedUntil: null } })).toBe(true);
    }
  });

  test('отложенный опрос возвращается в срок откладывания', () => {
    expect(npsDue({ now, memberSince: ago(400), last: { state: 'postponed', createdOn: ago(3), postponeCount: 1, postponedUntil: later(11) } })).toBe(false);
    expect(npsDue({ now, memberSince: ago(400), last: { state: 'postponed', createdOn: ago(14), postponeCount: 1, postponedUntil: now } })).toBe(true);
  });
});

describe('откладывание', () => {
  test('первое откладывание открывает окно на 14 дней', () => {
    expect(npsPostpone({ now, last: null })).toEqual({ reuse: false, state: 'postponed', postponeCount: 1, postponedUntil: later(14) });
  });

  test('второе откладывание в том же окне закрывает его без ответа', () => {
    expect(npsPostpone({ now, last: { state: 'postponed', createdOn: ago(14), postponeCount: 1, postponedUntil: now } })).toEqual({ reuse: true, state: 'skipped', postponeCount: 2, postponedUntil: null });
  });

  test('откладывание после закрытого окна открывает новое', () => {
    expect(npsPostpone({ now, last: { state: 'answered', createdOn: ago(120), postponeCount: 0, postponedUntil: null } })).toEqual({ reuse: false, state: 'postponed', postponeCount: 1, postponedUntil: later(14) });
  });

  test('отложенное окно старше 90 дней не продолжается', () => {
    expect(npsPostpone({ now, last: { state: 'postponed', createdOn: ago(91), postponeCount: 1, postponedUntil: ago(77) } }).reuse).toBe(false);
  });
});
