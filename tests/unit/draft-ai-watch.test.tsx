import { expect, test, vi } from 'vitest';

// Решение 0244, U-M13: пока Claude готовит черновик, страница не обновляется раз в 3 секунды (обновление пересоздавало
// редактор под курсором автора, который уже пишет). Панель опрашивает состояние задачи и обновляет страницу один раз,
// только когда модель записала текст в черновик; иначе просто убирает фразу ожидания.

vi.mock('@/app/[locale]/(agent)/agent/solutions/[number]/actions/draft-ai', () => ({ draftAiStatusAction: async () => ({ ok: true, status: 'pending' }) }));
const { afterDraftStatus } = await import('@/app/[locale]/(agent)/agent/solutions/[number]/DraftAiWatch');

test('U-M13: обновление страницы только когда текст модели уже в черновике', () => {
  expect(afterDraftStatus('pending')).toBe('wait');
  expect(afterDraftStatus(null)).toBe('wait');
  expect(afterDraftStatus('ready')).toBe('refresh');
  expect(afterDraftStatus('not_confident')).toBe('refresh');
  for (const status of ['failed', 'limited', 'unavailable', 'disabled', 'skipped'] as const) expect(afterDraftStatus(status)).toBe('hide');
});
