import { expect, test } from 'vitest';
import { breachPercent, clientFlags, type ClientHealthStats } from '@/modules/hdt/client-health';

// Признаки клиента, которому нужно внимание (план SQ1, решение 0426).

const calm: ClientHealthStats = { created: 20, urgent: 1, rated: 5, csatAverage: 4.6, low: 1, reopened: 2, slaDecided: 30, slaBreached: 6, npsAnswers: 2, npsDetractors: 0, recent: 4, prior: 9, competitorTickets: 0 };

test('спокойный клиент без признаков: пороги не превышены', () => {
  expect(clientFlags(calm)).toEqual([]);
  expect(breachPercent(calm)).toBe(20);
});

test('каждый признак по своему порогу, порядок постоянный', () => {
  expect(clientFlags({ ...calm, low: 2 })).toEqual(['low_ratings']);
  expect(clientFlags({ ...calm, npsDetractors: 1 })).toEqual(['nps_detractor']);
  expect(clientFlags({ ...calm, reopened: 3 })).toEqual(['reopened']);
  expect(clientFlags({ ...calm, slaBreached: 7 })).toEqual(['sla_breaches']);
  expect(clientFlags({ ...calm, low: 3, npsDetractors: 1, reopened: 4, slaBreached: 10 })).toEqual(['low_ratings', 'nps_detractor', 'reopened', 'sla_breaches']);
});

test('нарушения сроков считаются только при пяти сроках с итогом', () => {
  expect(clientFlags({ ...calm, slaDecided: 4, slaBreached: 4 })).toEqual([]);
  expect(clientFlags({ ...calm, slaDecided: 5, slaBreached: 2 })).toEqual(['sla_breaches']);
  expect(breachPercent({ slaDecided: 0, slaBreached: 0 })).toBeNull();
});
