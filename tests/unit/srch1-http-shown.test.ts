import { expect, test, vi } from 'vitest';
import { dbRows } from '../e2e/helpers/db';
import { shownControl } from '../e2e/helpers/srch1-http';

vi.mock('../e2e/helpers/db', () => ({ dbRows: vi.fn() }));
// Как в Playwright, мягкая проверка не прерывает следующую ступень.
vi.mock('@playwright/test', () => ({
  expect: Object.assign((value: unknown) => expect(value), { soft: () => ({ toBe: vi.fn(), toEqual: vi.fn() }) }),
}));

const token = 'test.' + Buffer.from(JSON.stringify({ sub: 'user', org: 'org' })).toString('base64url') + '.test';
const row = { org_id: 'org', user_id: 'user', hits: 2, ordered: true };
const foreign = { ...row, user_id: 'other' };

test.each([
  { rows: [{ ...row, ordered: false }] },
  { rows: [row, foreign] },
  { rows: [foreign] },
])('расхождение показов останавливает нагрузку до следующей ступени, случай %#', async ({ rows }) => {
  const check = shownControl([token], [], 1);
  vi.mocked(dbRows).mockResolvedValueOnce(rows);
  await expect(check(1, [{ text: 'два слова', locale: 'ru', expectHits: true }])).rejects.toThrow();
});
