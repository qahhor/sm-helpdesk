import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { compareUsage, parseFeed, dueStep, moneyByCurrency, riskAdvice, shiftDay } from '@/modules/hdt/care-prevention';

const load = (date: string) => parseFeed('usage', date, readFileSync('tests/fixtures/ret1/P1/' + date + '/usage.csv'), 5);

test('RET1. Срезы P1, пороги, неизвестные значения и неполные дни', () => {
  const before = load('2026-10-31');
  const after = load('2026-11-30');
  const expected = readFileSync('tests/fixtures/ret1/P1/expected.csv', 'utf8').trim().split(/\r?\n/).slice(1);
  for (const [i, line] of expected.entries()) {
    const [company, drop, quiet, signals] = line.split(',');
    const row = after[i]!;
    expect(row.key.endsWith('/' + company)).toBe(true);
    const result = compareUsage('2026-11-30', row, before[i]);
    expect([result.drop, result.quiet, result.signals.length]).toEqual([drop, quiet, Number(signals)]);
  }
  expect(compareUsage('2026-11-30', after[0], { ...before[0]!, plan: 'other' }).drop).toBe('unknown');
  expect(compareUsage('2026-11-30', { ...after[1]!, login: '2026-11-17T00:00:00+05:00' }).quiet).toBe('no');
  expect(compareUsage('2026-11-30', { ...after[1]!, login: '2026-11-16T23:59:59+05:00' }).quiet).toBe('yes');
  expect(compareUsage('2026-11-30', undefined).signals).toEqual([]);
  expect(shiftDay('2026-11-30', -30)).toBe('2026-10-31');
});

test('RET1. Выгрузка отклоняет подмену заголовка, дубли, неверные даты и контрольные числа', () => {
  const csv = readFileSync('tests/fixtures/ret1/P1/2026-11-30/usage.csv','utf8').trim();
  expect(parseFeed('usage','2026-11-30',Buffer.from(csv.replace('2026-11-30T00','2026-11-30T23')),5)).toHaveLength(5);
  for (const sample of [csv.replace('seats','price'), csv.replace(',0002,',',0001,'), csv.replace('2026-11-30T','2026-12-01T'), csv.replace(',80,',',-1,')])
    expect(() => parseFeed('usage','2026-11-30', Buffer.from(sample), 5)).toThrow();
  expect(() => parseFeed('usage','2026-11-30',Buffer.from(csv), 1)).toThrow();
  expect(() => parseFeed('amounts','2026-11-30',Buffer.from('payer_key,currency,amount\nA,USD,-100'),1)).toThrow();
});

test('RET1. Первое напоминание после пропуска границы, отмена и прошедшая дата', () => {
  expect([31,30,18,14,13,7,1,0,-1].map((n) => dueStep(n,'planned'))).toEqual([null,30,30,14,14,7,7,7,null]);
  expect(dueStep(7,'cancelled')).toBeNull();
  expect(dueStep(7,'renewed')).toBeNull();
});

test('RET1. Денежные итоги точны и валюты не смешиваются', () => {
  const data = parseFeed('amounts','2026-11-30',Buffer.from('payer_key,currency,amount\nA,USD,0.10\nB,USD,0.20\nA,UZS,125000.55'),3);
  expect(moneyByCurrency(data)).toEqual({ USD: '0.30', UZS: '125000.55' });
  expect(moneyByCurrency([])).toEqual({});
});

test('RET1. Индекс объясним, пропуски не дают ложной сотни и обещания удержания', () => {
  expect(riskAdvice([], false).score).toBeNull();
  expect(riskAdvice(['leaving','leaving'], true)).toEqual(riskAdvice(['leaving'], true));
  expect(riskAdvice(['leaving','low_ratings','licences_drop','no_login_14d'],true).score).toBeGreaterThanOrEqual(0);
  expect(riskAdvice(['no_login_14d'],true).action).toBe('access');
});
