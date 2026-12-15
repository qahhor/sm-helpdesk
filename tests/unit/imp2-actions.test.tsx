import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

// Итог "Взять себе" и смены статуса по ответу действия (план IMP2, решение 4): кнопка в браузере шлёт early=1 и
// получает коды итога без перерисованной страницы; без early (форма до загрузки скриптов) итог уходит в cookie и
// страница перечитывается в том же ответе, как раньше (решение 0321). Отказ "уже взял другой" приходит с именем.

const { set, refresh, takeTicket, setStatus } = vi.hoisted(() => ({ set: vi.fn(), refresh: vi.fn(), takeTicket: vi.fn(), setStatus: vi.fn() }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'ru', getTranslations: async () => (key: string) => key }));
vi.mock('@/modules/hdu/api', () => ({ requireStaffActor: async () => ({ actor: { type: 'staff', staffRole: 'agent_l1' } }) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-hub-path': '/ru/agent/tickets/SUP-15?queue=all' }), cookies: async () => ({ set }) }));
vi.mock('next/cache', () => ({ refresh }));
vi.mock('@/env', () => ({ env: { HUB_URL: 'https://hub.test' } }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect ${url}`); } }));
vi.mock('@/modules/hdt/api', async (importOriginal) => ({ ...(await importOriginal<object>()), takeTicket, setStatus }));

const { takeAction, statusAction } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/status-actions');
const { HdtError } = await import('@/modules/hdt/error');
const { noticeCookieValue, parseTicketNotice } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/notice-cookie');

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

test('кнопка в браузере: итог ответом действия, без cookie и перечитывания в ответе', async () => {
  set.mockClear();
  refresh.mockClear();
  takeTicket.mockResolvedValueOnce(undefined);
  const notice = await takeAction(form({ number: '15', early: '1' }));
  expect(notice).toMatchObject({ done: 'taken' });
  expect(notice!.id).toMatch(/^[a-z0-9]{1,24}$/);
  expect(set).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

test('обращение уже взял другой: ошибка с именем взявшего вместо итога; в cookie имени нет', async () => {
  takeTicket.mockRejectedValueOnce(new HdtError('already_taken', { holderId: '00000000-0000-4000-8000-000000000001', holderName: 'Камила' }));
  const notice = await takeAction(form({ number: '15', early: '1' }));
  expect(notice).toMatchObject({ error: 'already_taken', holder: 'Камила' });
  expect(notice!.done).toBeUndefined();
  const cookie = noticeCookieValue(notice!);
  expect(cookie).not.toContain('holder');
  expect(parseTicketNotice(cookie)).toEqual({ error: 'already_taken', id: notice!.id });
});

test('обращение изменили другие: код и сводка изменений ответом действия', async () => {
  setStatus.mockRejectedValueOnce(new HdtError('changed', { changed: { newMessages: 2, statusChanged: true, assigneeChanged: false } }));
  expect(await statusAction(form({ number: '15', to: 'waiting_client', early: '1' }))).toMatchObject({ error: 'changed', ch: '2.1.0' });
});

test('форма до загрузки скриптов: итог в cookie страницы и перечитывание в том же ответе, как раньше', async () => {
  set.mockClear();
  refresh.mockClear();
  takeTicket.mockResolvedValueOnce(undefined);
  expect(await takeAction(form({ number: '15' }))).toBeNull();
  expect(set).toHaveBeenCalledTimes(1);
  const [name, value, options] = set.mock.calls[0]!;
  expect(name).toBe('hub-ticket-notice');
  expect(new URLSearchParams(value).get('done')).toBe('taken');
  expect(options).toMatchObject({ path: '/ru/agent/tickets/SUP-15', maxAge: 60, httpOnly: false });
  expect(refresh).toHaveBeenCalledTimes(1);
});

test('страница и шапка: ранний итог над перепиской, "Взять себе" и статус через форму с ранним итогом', () => {
  const dir = 'src/app/[locale]/(agent)/agent/tickets/[number]';
  const page = readFileSync(join(process.cwd(), dir, 'page.tsx'), 'utf8');
  const header = readFileSync(join(process.cwd(), dir, 'TicketHeaderActions.tsx'), 'utf8');
  expect(page).toMatch(/<TicketNoticeProvider\s+noticeId=\{notice\?\.id \?\? null\}/);
  expect(page).toMatch(/<NoticeCookieClear id=\{notice\.id\} \/>\}\s+<EarlyNotice \/>/);
  expect(header).toMatch(/<TicketActionForm action=\{takeAction\}>/);
  expect(header.match(/<TicketActionForm action=\{statusAction\}/g)).toHaveLength(2);
  expect(header).not.toMatch(/<form action=\{(takeAction|statusAction)\}/);
});
