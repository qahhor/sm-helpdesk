import { expect, test, vi } from 'vitest';
import { linkTicketAction } from '@/app/[locale]/(agent)/agent/problems/actions';

vi.mock('next-intl/server', () => ({ getLocale: async () => 'ru' }));
vi.mock('@/modules/hdu/api', () => ({ requireStaffActor: async () => ({}) }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({
    'x-hub-path': '/ru/agent/tickets/SUP-15?queue=all&sort=sla&q=orders&tag=00000000-0000-4000-8000-000000000010&page=2',
  }),
}));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));

test('ошибка привязки известной проблемы сохраняет фильтры и страницу очереди', async () => {
  const form = new FormData();
  form.set('ticketNumber', '15');
  form.set('problem', '?');
  const context = new URLSearchParams({
    queue: 'all', sort: 'sla', q: 'orders', tag: '00000000-0000-4000-8000-000000000010', page: '2', error: 'problem_not_found',
  });
  await expect(linkTicketAction(form)).rejects.toThrow(`/ru/agent/tickets/SUP-15?${context}`);
});
