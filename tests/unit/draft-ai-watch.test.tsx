import { expect, test, vi } from 'vitest';

// Решение 0244, U-M13: пока Claude готовит черновик, страница не обновляется раз в 3 секунды (обновление пересоздавало
// редактор под курсором автора, который уже пишет). Панель опрашивает состояние задачи и обновляет страницу один раз,
// только когда модель записала текст в черновик. Иначе фраза ожидания сменяется итогом задачи (HDK1 У6, решение 0513):
// сбой, предел или "вы начали писать раньше" не пропадают молча.

vi.mock('@/app/[locale]/(agent)/agent/solutions/[number]/actions/draft-ai', () => ({ draftAiStatusAction: async () => ({ ok: true, status: 'pending' }) }));
const { afterDraftStatus, draftAiNotice } = await import('@/app/[locale]/(agent)/agent/solutions/[number]/DraftAiWatch');

test('U-M13: обновление страницы только когда текст модели уже в черновике', () => {
  expect(afterDraftStatus('pending')).toBe('wait');
  expect(afterDraftStatus(null)).toBe('wait');
  expect(afterDraftStatus('ready')).toBe('refresh');
  expect(afterDraftStatus('not_confident')).toBe('refresh');
  for (const status of ['failed', 'limited', 'unavailable', 'disabled', 'skipped'] as const) expect(afterDraftStatus(status)).toBe('show');
});

test('HDK1 У6: итог задачи и тайм-аут опроса видны текстом', () => {
  const texts = { status: { failed: 'Сбой.', limited: 'Предел.', unavailable: 'Нет AI.', disabled: 'Выключено.', skipped: 'Вы начали писать.' }, overdue: 'Дольше обычного.' };
  expect(draftAiNotice('failed', texts)).toEqual({ tone: 'danger', text: 'Сбой.' });
  expect(draftAiNotice('skipped', texts)).toEqual({ tone: 'info', text: 'Вы начали писать.' });
  expect(draftAiNotice('overdue', texts)).toEqual({ tone: 'info', text: 'Дольше обычного.' });
});
