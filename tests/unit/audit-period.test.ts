import { expect, test, vi } from 'vitest';

vi.mock('@/modules/hdt/api/live', () => ({ liveTicketId: vi.fn() }));

const { auditPeriodError, readAuditFilters } = await import('@/app/[locale]/(agent)/agent/settings/audit/query');

// Период журнала (план HDC1, шаг 6; разбор hdc И3): пустое поле "С" показывает подставленную дату, а не пустоту,
// за которой молча стоят 7 дней; "С" позже "По" даёт сообщение у полей, а не пустой список.

test('поле "С" без значения и пустое: подставленная дата неделю назад', () => {
  const absent = readAuditFilters({});
  const empty = readAuditFilters({ from: '' });
  expect(absent.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(empty.from).toBe(absent.from);
  expect(readAuditFilters({ from: '   ' }).from).toBe(absent.from);
});

test('"С" позже "По": ошибка периода; равные даты и пустое "По" допустимы', () => {
  expect(auditPeriodError(readAuditFilters({ from: '2026-12-10', to: '2026-12-01' }))).toBe('from_after_to');
  expect(auditPeriodError(readAuditFilters({ from: '2026-12-01', to: '2026-12-01' }))).toBeNull();
  expect(auditPeriodError(readAuditFilters({ from: '2026-12-01' }))).toBeNull();
  expect(auditPeriodError(readAuditFilters({ from: '2026-12-01', to: '2026-12-10' }))).toBeNull();
});
