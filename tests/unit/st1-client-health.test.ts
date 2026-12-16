import { expect, test } from 'vitest';
import { CLIENT_HEALTH_DAYS, clientFlags, type ClientHealthStats, competitorWordsOf } from '@/modules/hdt/client-health';

// Признаки риска оттока из стратегии Smartup (план ST1, Б1 и Б2): окно 90 дней, всплеск обращений, упоминание конкурента.

const calm: ClientHealthStats = {
  created: 20,
  urgent: 1,
  rated: 5,
  csatAverage: 4.6,
  low: 1,
  reopened: 2,
  slaDecided: 30,
  slaBreached: 6,
  npsAnswers: 2,
  npsDetractors: 0,
  recent: 4,
  prior: 9,
  competitorTickets: 0,
};

test('окно признаков 90 дней', () => {
  expect(CLIENT_HEALTH_DAYS).toBe(90);
});

test('всплеск: за 30 дней вдвое больше среднего месяца прежних 90 дней и не меньше 5', () => {
  expect(clientFlags(calm)).toEqual([]);
  // Среднее прежних трёх месяцев 3, за месяц 6: вдвое больше.
  expect(clientFlags({ ...calm, recent: 6, prior: 9 })).toEqual(['volume_spike']);
  // Меньше пяти обращений за месяц: не всплеск, даже если прежде было пусто почти.
  expect(clientFlags({ ...calm, recent: 4, prior: 1 })).toEqual([]);
  // Новый клиент без прежних обращений: идёт внедрение, это не всплеск жалоб.
  expect(clientFlags({ ...calm, recent: 12, prior: 0 })).toEqual([]);
  expect(clientFlags({ ...calm, recent: 5, prior: 9 })).toEqual([]);
});

test('упоминание конкурента: хотя бы одно обращение со словом из списка; порядок признаков постоянный', () => {
  expect(clientFlags({ ...calm, competitorTickets: 1 })).toEqual(['competitor']);
  expect(clientFlags({ ...calm, low: 2, recent: 8, prior: 3, competitorTickets: 2 })).toEqual(['low_ratings', 'volume_spike', 'competitor']);
});

test('список слов конкурентов: обрезка, без повторов без учёта регистра, неверное значение даёт пустой список', () => {
  expect(competitorWordsOf(['  Sales Doctor ', 'sales doctor', 'Ritm', 'x'])).toEqual(['Sales Doctor', 'Ritm']);
  expect(competitorWordsOf('Sales Doctor')).toEqual([]);
  expect(competitorWordsOf(null)).toEqual([]);
  expect(competitorWordsOf(Array.from({ length: 40 }, (_, i) => `слово${i}`))).toHaveLength(30);
});

test('Б4: цель "решение в срок" из настройки: целое от 80 до 100, иначе 90 по умолчанию', async () => {
  const { RESOLUTION_TARGET_DEFAULT, resolutionTargetOf } = await import('@/modules/hdt/pref');
  expect(RESOLUTION_TARGET_DEFAULT).toBe(90);
  expect(resolutionTargetOf(95)).toBe(95);
  expect(resolutionTargetOf(undefined)).toBe(90);
  expect(resolutionTargetOf(79)).toBe(90);
  expect(resolutionTargetOf(101)).toBe(90);
  expect(resolutionTargetOf(92.5)).toBe(90);
  expect(resolutionTargetOf('95')).toBe(90);
});
