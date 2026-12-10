import { expect, test, vi } from 'vitest';
import { linkTicketAction } from '@/app/[locale]/(agent)/agent/problems/actions';

// Ошибка привязки известной проблемы со страницы обращения: страница остаётся та же, с фильтрами и страницей
// очереди в адресе, итог приходит в cookie этой страницы без перехода (план UX8, решение П4).

const { set, refresh } = vi.hoisted(() => ({ set: vi.fn(), refresh: vi.fn() }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'ru' }));
vi.mock('@/modules/hdu/api', () => ({ requireStaffActor: async () => ({}) }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({
    'x-hub-path': '/ru/agent/tickets/SUP-15?queue=all&sort=sla&q=orders&tag=00000000-0000-4000-8000-000000000010&page=2',
  }),
  cookies: async () => ({ set }),
}));
vi.mock('next/cache', () => ({ refresh }));
vi.mock('@/env', () => ({ env: { HUB_URL: 'https://hub.test' } }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));

test('ошибка привязки известной проблемы: та же страница с фильтрами очереди, итог в cookie страницы', async () => {
  const form = new FormData();
  form.set('ticketNumber', '15');
  form.set('problem', '?');
  await linkTicketAction(form);
  expect(set).toHaveBeenCalledTimes(1);
  const [name, value, options] = set.mock.calls[0]!;
  expect(name).toBe('hub-ticket-notice');
  expect(new URLSearchParams(value).get('error')).toBe('problem_not_found');
  expect(options).toMatchObject({ path: '/ru/agent/tickets/SUP-15', maxAge: 60, sameSite: 'lax', secure: true });
  expect(refresh).toHaveBeenCalledTimes(1);
});
