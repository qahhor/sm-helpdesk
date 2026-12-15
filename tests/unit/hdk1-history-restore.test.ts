import { expect, test } from 'vitest';
import { restoreNeedsConfirm } from '@/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/history-rules';

// HDK1 У1 (решение 0513): "Вернуть" прежнюю версию заменяет черновик языка. Если черновик есть, кнопка сначала спрашивает.
test('restoreNeedsConfirm: черновик есть - нужен вопрос, черновика нет - возврат сразу', () => {
  expect(restoreNeedsConfirm([{ state: 'published' }, { state: 'superseded' }])).toBe(false);
  expect(restoreNeedsConfirm([{ state: 'draft' }, { state: 'published' }])).toBe(true);
  expect(restoreNeedsConfirm([{ state: 'in_review' }, { state: 'published' }])).toBe(false);
});
