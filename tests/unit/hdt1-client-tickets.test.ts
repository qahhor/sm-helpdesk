import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// План HDT1, И8: пустой результат в кабинете клиента тем же общим EmptyState, что у сотрудника. Скелетона у списка
// нет намеренно (решение 0470), поэтому И9 не делается.

const dir = new URL('../../src/app/[locale]/(portal)/tickets/(list)/', import.meta.url);

test('пустой результат отбора общим EmptyState со сбросом', () => {
  const page = readFileSync(new URL('page.tsx', dir), 'utf8');
  expect(page).toMatch(/<EmptyState\s+kind="no-results"[\s\S]*?reset=\{\{ href: '\/tickets', label: t\('tickets\.list\.reset'\) \}\}/);
});
