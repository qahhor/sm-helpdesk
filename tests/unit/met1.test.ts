import { expect, test } from 'vitest';
import { comparison, percentageChange, previousDays } from '@/modules/hdt/service-review';
import { languageSummary } from '@/modules/hdk/content-review';
import { parsePeriod } from '@/modules/hdt/metrics-util';

test('сравнение по календарю не захватывает сегодняшний день и переживает смену времени', () => {
  const zone = 'Europe/Berlin';
  const now = new Date('2026-03-31T13:00Z');
  const period = previousDays(now, zone, 28);
  expect(period).toMatchObject({ fromDay: '2026-03-03', toDay: '2026-03-30', days: 28 });
  expect(comparison(period, zone, now)).toMatchObject({ fromDay: '2026-02-03', toDay: '2026-03-02', to: period.from });
  expect(comparison(parsePeriod({ period: '7' }, now, zone)!, zone, now)).toBeNull();
});

test('изменение в процентных пунктах до округления, нулевая база не даёт результата', () => {
  expect(percentageChange({ ok: 27, total: 32 }, { ok: 9, total: 10 })).toBe(-5.6);
  expect(percentageChange({ ok: 0, total: 1 }, { ok: 0, total: 0 })).toBeNull();
  expect(percentageChange({ ok: 0, total: 0 }, { ok: 1, total: 1 })).toBeNull();
});

test('у выпуска нужен свой заголовок и тексты всех пунктов, пустой выпуск не готов', () => {
  expect(languageSummary(5, true, 4)).toEqual({ ready: false, missing: 1 });
  expect(languageSummary(5, false, 5).ready).toBe(false);
  expect(languageSummary(5, true, 5).ready).toBe(true);
  expect(languageSummary(0, true, 0).ready).toBe(false);
});
