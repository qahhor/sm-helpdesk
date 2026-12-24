import { expect, test, vi } from 'vitest';
import { ticketSearchAction } from '@/app/[locale]/(agent)/agent/organizations/[orgId]/ticket-search-actions';

const mocks = vi.hoisted(() => ({
  staff: { actor: { type: 'staff', userId: 'employee', staffRole: 'agent_l1' } },
  load: vi.fn(),
  limit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock('@/modules/hdu/api', () => ({ requireStaffActor: async () => mocks.staff }));
vi.mock('@/modules/hdc/api', () => ({ consumeRateLimit: mocks.limit, rateKey: (scope: string, userId: string) => scope + ':' + userId }));
vi.mock('@/modules/hdt/api/history', () => ({ searchTicketHistory: mocks.load }));
vi.mock('@/i18n/dates', () => ({ getDates: async () => ({ dateTime: () => '15.12.2026' }) }));

test('история отдаёт только поля таблицы и продолжение, сессия сотрудника берётся на сервере', async () => {
  const stamp = '2026-12-15T11:00:00.123Z';
  const ticket = { title: 'Сверка кассы', number: 1042, source: 'portal', status: 'new' };
  const next = { at: stamp, number: ticket.number, signature: 'подпись' };
  mocks.load.mockResolvedValueOnce({
    rows: [{ ...ticket, createdOn: new Date(stamp), orgId: 'org', authorId: 'author', description: 'Описание' }],
    next,
  });
  const query = { orgId: 'org', userId: 'member', q: 'кассы' };
  expect(await ticketSearchAction(query)).toEqual({ rows: [{ ...ticket, stamp, time: '15.12.2026' }], next });
  expect(mocks.load).toHaveBeenCalledWith(mocks.staff, query);
  expect(mocks.limit).toHaveBeenCalledWith('ticket-history:employee', expect.objectContaining({ windowSec: 60 }));
});

test('при частых запросах серверное действие возвращает явный отказ без поиска', async () => {
  mocks.load.mockClear();
  mocks.limit.mockResolvedValueOnce({ allowed: false });
  expect(await ticketSearchAction({ q: 'касса' })).toEqual({ error: 'rate' });
  expect(mocks.load).not.toHaveBeenCalled();
});
