import { NextRequest } from 'next/server';
import { beforeEach, expect, test, vi } from 'vitest';

// Выгрузка журнала аудита: отказ (предел частоты, несвежий вход) возвращает на экран журнала перенаправлением.
// Перенаправление тоже ответ закрытой зоны и не кешируется (план HO1, Д: полный прогон нашёл 303 без Cache-Control).

const { FakeHdcError, exportAuditNamed } = vi.hoisted(() => {
  class FakeHdcError extends Error {
    readonly code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  }
  return { FakeHdcError, exportAuditNamed: vi.fn() };
});

vi.mock('next-intl/server', () => ({ getTranslations: async () => Object.assign((key: string) => key, { has: () => false }) }));
vi.mock('@/modules/hdc/api', () => ({
  AUDIT_EXPORT_MAX_ROWS: 10,
  AUDIT_OBJECT_TYPES: [],
  isHdcError: (error: unknown) => error instanceof FakeHdcError,
  isOwnNavigation: () => true,
}));
vi.mock('@/modules/hdt/api', () => ({ buildCsv: () => 'csv' }));
vi.mock('@/modules/hdu/api', () => ({ currentStaff: async () => ({ actor: { type: 'user' } }), exportAuditNamed: (...args: unknown[]) => exportAuditNamed(...args) }));
vi.mock('@/app/[locale]/(agent)/agent/settings/audit/query', () => ({ auditInput: async () => ({}), auditPeriodError: () => null, readAuditFilters: () => ({}) }));

const call = async () => {
  const { GET } = await import('@/app/[locale]/(agent)/agent/settings/audit/export/route');
  const request = new NextRequest('http://localhost:3000/ru/agent/settings/audit/export?action=ticket.created');
  return GET(request, { params: Promise.resolve({ locale: 'ru' }) });
};

// Скобки нужны: функцию, которую вернул beforeEach, Vitest вызывает как очистку после теста.
beforeEach(() => {
  exportAuditNamed.mockReset();
});

test('отказ выгрузки: перенаправление на журнал с кодом ошибки и без кеша', async () => {
  exportAuditNamed.mockRejectedValue(new FakeHdcError('rate_limited'));
  const response = await call();
  expect(response.status).toBe(303);
  const location = new URL(response.headers.get('location') ?? '');
  expect(location.pathname).toBe('/ru/agent/settings/audit');
  expect(location.searchParams.get('exportError')).toBe('rate_limited');
  expect(location.searchParams.get('action')).toBe('ticket.created');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
});

test('нет права на выгрузку: 403 без кеша', async () => {
  exportAuditNamed.mockRejectedValue(new FakeHdcError('forbidden'));
  const response = await call();
  expect(response.status).toBe(403);
  expect(response.headers.get('cache-control')).toBe('no-store');
});

test('успешная выгрузка: файл CSV без кеша', async () => {
  exportAuditNamed.mockResolvedValue({ items: [], truncated: false });
  const response = await call();
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
  expect(response.headers.get('cache-control')).toBe('no-store');
});
