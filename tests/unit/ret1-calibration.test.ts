import { expect, test } from 'vitest';
import { assessForecast, renewalInterval } from '@/modules/hdt/care-calibration';

const months = Array.from({ length: 8 }, (_, i) => ({
  month: '2026-0' + (i+1), all: 20, lost: 6, warned: 10, hits: 5, complete: true,
}));
test('RET1. Проверка прогноза по времени. Пробелы, неполный охват и малые группы блокируют оценку', () => {
  expect(assessForecast(months.slice(1))).toBeNull();
  expect(assessForecast(months.map((r,i) => i === 1 ? {...r, complete:false} : r))).toBeNull();
  expect(assessForecast(months.map((r) => ({...r, warned:1, hits:1})))).toBeNull();
  expect(assessForecast(months.map((r,i) => i === 7 ? {...r, month:'2026-09'} : r))).toBeNull();
});
test('RET1. Только будущие месяцы проверяют качество, они не меняют обученную оценку', () => {
  const good = assessForecast(months);
  expect(good?.passed).toBe(true);
  const poor = assessForecast(months.map((r,i) => i < 6 ? r : {...r, hits:1}));
  expect(poor?.passed).toBe(false);
  expect(poor?.estimate).toEqual(good?.estimate);
  expect(poor?.error).toBeGreaterThan(poor!.baseline);
  expect(assessForecast(months.map((r) => ({...r, hits:3})))?.passed).toBe(false);
});
test('RET1. Незавершённые продления и пустая база без доли. Малая выборка даёт широкий интервал', () => {
  expect(renewalInterval({ due: 2, renewed: 1, pending: 1 })).toBeNull();
  expect(renewalInterval({ due: 0, renewed: 0, pending: 0 })).toBeNull();
  const band = renewalInterval({due: 1, renewed: 1, pending: 0});
  expect(band?.low).toBeLessThan(0.25);
  expect(band?.high).toBeCloseTo(1);
});
