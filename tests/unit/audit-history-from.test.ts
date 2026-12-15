import { expect, test, vi } from 'vitest';

vi.mock('@/modules/hdt/api/live', () => ({ liveTicketId: vi.fn() }));

const { objectHistoryFrom } = await import('@/app/[locale]/(agent)/agent/settings/audit/query');

// Ссылка "все записи объекта" (план HDC1, шаг 4; разбор hdc И2): поле "С" ставится на начало срока хранения журнала
// (3 года), а не наследует неделю по умолчанию. История обращения или настройки старше недели видна по ссылке.

test('начало истории объекта: та же дата 3 года назад в часовом поясе портала', () => {
  expect(objectHistoryFrom(new Date('2026-12-15T10:00:00Z'))).toBe('2023-12-15');
  // 29 февраля: 3 года назад такой даты нет, берётся 1 марта.
  expect(objectHistoryFrom(new Date('2028-02-29T10:00:00Z'))).toBe('2025-03-01');
});
