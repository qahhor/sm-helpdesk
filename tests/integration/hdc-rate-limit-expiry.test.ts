import { expect, test } from 'vitest';
import { cleanupRateLimits, consumeRateLimit, peekRateLimit } from '@/modules/hdc/rate-limit';
import { pools } from './helpers/db';

// Срок строки счётчика частоты (план HDC1, шаг 2; решение 0515): у каждой строки своё окно, ночная очистка удаляет строку только
// после конца её окна плюс сутки. Раньше очистка брала самое длинное окно из общего перечня (сутки) и стирала
// отметки "раз в месяц" через 2 суток: сигнал о расходах WhatsApp уходил дежурным снова каждые 2 суток.

const DAY = 86_400_000;
const start = new Date(Date.UTC(2026, 11, 1, 6, 0));
const after = (days: number) => new Date(start.getTime() + days * DAY);
const exists = async (code: string) => (await pools.root.query(`select 1 from hdc_rate_limits where code = $1`, [code])).rowCount === 1;

test('отметка на 32 суток переживает ночную очистку и держит повтор закрытым весь срок', async () => {
  const month = { limit: 1, windowSec: 32 * 86_400 };
  const code = 'test:hdc1:wa-spend-50';
  expect((await consumeRateLimit(code, month, start)).allowed).toBe(true);
  await cleanupRateLimits(after(3));
  expect(await exists(code)).toBe(true);
  expect((await peekRateLimit(code, month, after(10))).allowed).toBe(false);
  await cleanupRateLimits(after(32));
  expect(await exists(code)).toBe(true);
  // Окно кончилось больше суток назад: строка удаляется.
  await cleanupRateLimits(after(33.1));
  expect(await exists(code)).toBe(false);
});

test('короткий счётчик удаляется через сутки после конца окна, а не раньше', async () => {
  const hour = { limit: 5, windowSec: 3600 };
  const code = 'test:hdc1:hourly';
  await consumeRateLimit(code, hour, start);
  await cleanupRateLimits(new Date(start.getTime() + 3600_000 + DAY - 60_000));
  expect(await exists(code)).toBe(true);
  await cleanupRateLimits(new Date(start.getTime() + 3600_000 + DAY + 60_000));
  expect(await exists(code)).toBe(false);
});

test('новое окно сдвигает срок строки', async () => {
  const day = { limit: 1, windowSec: 86_400 };
  const code = 'test:hdc1:day';
  await consumeRateLimit(code, day, start);
  await consumeRateLimit(code, day, after(2));
  const [row] = (await pools.root.query(`select expires_on from hdc_rate_limits where code = $1`, [code])).rows;
  expect(new Date(row.expires_on).getTime()).toBe(after(3).getTime());
});

test('строка, записанная без срока (прежняя версия приложения во время выкладки), получает срок по умолчанию', async () => {
  const code = 'test:hdc1:legacy';
  await pools.root.query(`insert into hdc_rate_limits (code, window_on, hits) values ($1, now(), 1)`, [code]);
  const [row] = (await pools.root.query(`select expires_on > now() as future from hdc_rate_limits where code = $1`, [code])).rows;
  expect(row.future).toBe(true);
});

test('очистка возвращает число удалённых строк', async () => {
  const minute = { limit: 1, windowSec: 60 };
  for (const n of [1, 2, 3]) await consumeRateLimit(`test:hdc1:count${n}`, minute, start);
  expect(await cleanupRateLimits(after(2))).toBeGreaterThanOrEqual(3);
});
