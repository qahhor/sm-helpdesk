import { expect, test } from 'vitest';
import { HDK_ERROR_CODES, HdkError } from '@/modules/hdk/error';
import { HDK_HTTP_STATUS, hdkProblemResponse } from '@/modules/hdk/api/problem';

// План HDK2, К16: одна таблица "код модуля в код HTTP" для всех обработчиков hdk. forbidden везде 403, rate_limited 429
// с Retry-After; ошибка не модуля уходит дальше (500 у обработчика).

test('у каждого кода модуля есть статус HTTP', () => {
  for (const code of HDK_ERROR_CODES) expect(HDK_HTTP_STATUS[code], code).toBeGreaterThanOrEqual(400);
  expect(HDK_HTTP_STATUS.forbidden).toBe(403);
  expect(HDK_HTTP_STATUS.invalid_input).toBe(400);
  expect(HDK_HTTP_STATUS.not_found).toBe(404);
  expect(HDK_HTTP_STATUS.conflict).toBe(409);
  expect(HDK_HTTP_STATUS.rate_limited).toBe(429);
});

test('ответ problem+json с кодом, Retry-After у rate_limited, заголовки обработчика сохраняются', async () => {
  const forbidden = hdkProblemResponse(new HdkError('forbidden'), { 'Cache-Control': 'no-store' });
  expect(forbidden.status).toBe(403);
  expect(forbidden.headers.get('cache-control')).toBe('no-store');
  expect(await forbidden.json()).toMatchObject({ status: 403, code: 'forbidden' });
  const limited = hdkProblemResponse(new HdkError('rate_limited', { retryAfterSec: 17 }));
  expect(limited.status).toBe(429);
  expect(limited.headers.get('retry-after')).toBe('17');
  expect(hdkProblemResponse(new HdkError('rate_limited')).headers.get('retry-after')).toBe('60');
});

test('ошибка не модуля уходит дальше', () => {
  expect(() => hdkProblemResponse(new Error('x'))).toThrow('x');
});
