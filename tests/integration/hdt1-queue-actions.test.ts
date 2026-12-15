import { expect, test, vi } from 'vitest';
import type { StaffContext } from '@/modules/hdu/api';
import { createTicket, listFilters, saveFilter } from '@/modules/hdt/api';
import { bulkQueueAction, deleteFilterAction, renameFilterAction, saveFilterAction } from '@/app/[locale]/(agent)/agent/queues/actions';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// План HDT1, Т1 и Т2: действия очереди поверх модуля обращений. Т1: смешанный итог массового действия (часть
// обращений сделана, часть отклонена) доходит до панели целиком, с кодом по каждому. Т2: сохранённые списки
// (сохранить, переименовать, удалить) возвращают на ту же очередь с итогом в адресе, чужой список не трогают.

const session = vi.hoisted(() => ({ current: null as StaffContext | null }));
vi.mock('@/modules/hdu/api', async (original) => ({
  ...(await original<typeof import('@/modules/hdu/api')>()),
  requireStaffActor: async () => {
    if (!session.current) throw new Error('нет сессии в тесте');
    return session.current;
  },
}));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'ru' }));
// Переход Next.js бросает исключение; здесь адрес перехода приходит в тексте ошибки.
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));

/** Адрес, на который действие перешло. */
async function redirectOf(run: () => Promise<unknown>): Promise<URL> {
  try {
    await run();
  } catch (error) {
    const match = /^redirect (.+)$/.exec((error as Error).message);
    if (match) return new URL(match[1]!, 'http://hub.test');
    throw error;
  }
  throw new Error('действие не перешло на страницу');
}

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const item of [value].flat()) data.append(key, item);
  return data;
};

const newTicket = async (member: { userId: string }, description: string) => {
  const { number } = await createTicket(await clientCtx(member), { description, type: 'bug', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  return { number, ticketId };
};
const row = (ticketId: string) => pools.root.query(`select assignee_id, queue, status from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);

// --- Т1: смешанный итог массовых действий ---

test('Т1: назначение: сделано одно, второе на второй линии и несуществующее отклонены с кодом каждое', async () => {
  const f = await seedTwoOrgs();
  session.current = staffCtx(f.l1);
  const t1 = await newTicket(f.aUser, 'Первая линия');
  const t2 = await newTicket(f.aUser, 'Вторая линия');
  await pools.root.query(`update hdt_tickets set queue = 'l2' where ticket_id = $1`, [t2.ticketId]);

  const state = await bulkQueueAction({ status: 'idle' }, form({ action: 'assign', assigneeId: f.l1.userId, numbers: [String(t1.number), String(t2.number), '999999'] }));
  expect(state).toEqual({
    status: 'done',
    done: [t1.number],
    refused: [
      { number: t2.number, code: 'forbidden' },
      { number: 999_999, code: 'not_found' },
    ],
  });
  expect((await row(t1.ticketId)).assignee_id).toBe(f.l1.userId);
  expect((await row(t2.ticketId)).assignee_id).toBeNull();
});

test('Т1: закрыть как дубль: номер основного из поля "SUP-n", само основное в отказе, остальные закрыты', async () => {
  const f = await seedTwoOrgs();
  session.current = staffCtx(f.l1);
  const into = f.tickets.aOrg.number;
  const t1 = await newTicket(f.aUser, 'Дубль один');
  const t2 = await newTicket(f.aUser, 'Дубль два');

  const state = await bulkQueueAction({ status: 'idle' }, form({ action: 'duplicate', into: `SUP-${into}`, numbers: [String(t1.number), String(into), String(t2.number)] }));
  expect(state).toEqual({ status: 'done', done: [t1.number, t2.number], refused: [{ number: into, code: 'merge_refused' }] });
  expect((await row(t1.ticketId)).status).toBe('closed');
  expect((await row(t2.ticketId)).status).toBe('closed');
});

test('Т1: неверный ввод всего действия: итог error без частичного выполнения', async () => {
  const f = await seedTwoOrgs();
  session.current = staffCtx(f.l1);
  const t1 = await newTicket(f.aUser, 'Без записки');
  // На вторую линию без обязательной записки и дубль без номера основного: отказ целиком, обращения не тронуты.
  expect(await bulkQueueAction({ status: 'idle' }, form({ action: 'queue_l2', numbers: [String(t1.number)] }))).toEqual({ status: 'error', code: 'invalid_input' });
  expect(await bulkQueueAction({ status: 'idle' }, form({ action: 'duplicate', into: 'не номер', numbers: [String(t1.number)] }))).toEqual({ status: 'error', code: 'invalid_input' });
  expect(await row(t1.ticketId)).toMatchObject({ queue: 'l1', status: 'new', assignee_id: null });
});

// --- Т2: сохранённые списки очереди ---

test('Т2: сохранить список: очередь, сортировка, поиск и отбор в списке, возврат на ту же очередь с итогом', async () => {
  const f = await seedTwoOrgs();
  session.current = staffCtx(f.l1);
  const url = await redirectOf(() =>
    saveFilterAction(form({ name: '  Склад P1  ', queue: 'all', sort: 'sla', q: 'склад', priority: 'p1', org: f.orgA.orgId, isShared: 'on' })),
  );
  expect(url.pathname).toBe('/ru/agent/queues');
  expect(Object.fromEntries(url.searchParams)).toEqual({ queue: 'all', sort: 'sla', q: 'склад', priority: 'p1', org: f.orgA.orgId, done: 'filter_saved' });
  const saved = (await listFilters(staffCtx(f.l1))).find((item) => item.name === 'Склад P1');
  expect(saved).toMatchObject({ isMine: true, query: { queue: 'all', sort: 'sla', q: 'склад', priority: 'p1', org: f.orgA.orgId } });
  // Общий список видят другие сотрудники.
  expect((await listFilters(staffCtx(f.care))).map((item) => item.name)).toContain('Склад P1');

  // Без очереди в форме список хранит очередь "Новые".
  await redirectOf(() => saveFilterAction(form({ name: 'Только поиск', q: 'касса' })));
  expect((await listFilters(staffCtx(f.l1))).find((item) => item.name === 'Только поиск')?.query).toMatchObject({ queue: 'new', q: 'касса' });
  expect((await listFilters(staffCtx(f.care))).map((item) => item.name)).not.toContain('Только поиск');
});

test('Т2: неверный список не сохраняется, итог filter_invalid, условия очереди остаются в адресе', async () => {
  const f = await seedTwoOrgs();
  session.current = staffCtx(f.l1);
  const empty = await redirectOf(() => saveFilterAction(form({ name: ' ', queue: 'mine', sort: 'sla' })));
  expect(Object.fromEntries(empty.searchParams)).toEqual({ queue: 'mine', sort: 'sla', error: 'filter_invalid' });
  const badOrg = await redirectOf(() => saveFilterAction(form({ name: 'Плохой', queue: 'all', org: 'acme' })));
  expect(badOrg.searchParams.get('error')).toBe('filter_invalid');
  expect(await listFilters(staffCtx(f.l1))).toEqual([]);
});

test('Т2: переименовать и удалить можно только свой список; чужой и несуществующий дают filter_missing', async () => {
  const f = await seedTwoOrgs();
  const mine = await saveFilter(staffCtx(f.l1), { name: 'Мой', query: { queue: 'all' }, isShared: true });
  const name = async () => (await listFilters(staffCtx(f.l1))).find((item) => item.filterId === mine)?.name;

  session.current = staffCtx(f.care);
  expect((await redirectOf(() => renameFilterAction(form({ filterId: mine, name: 'Чужое', queue: 'all' })))).searchParams.get('error')).toBe('filter_missing');
  expect((await redirectOf(() => deleteFilterAction(form({ filterId: mine, queue: 'all' })))).searchParams.get('error')).toBe('filter_missing');
  expect(await name()).toBe('Мой');

  session.current = staffCtx(f.l1);
  // Неверное название: filter_invalid, не filter_missing.
  expect((await redirectOf(() => renameFilterAction(form({ filterId: mine, name: ' ' })))).searchParams.get('error')).toBe('filter_invalid');
  const renamed = await redirectOf(() => renameFilterAction(form({ filterId: mine, name: 'Мой срочный', queue: 'all', sort: 'sla' })));
  expect(Object.fromEntries(renamed.searchParams)).toEqual({ queue: 'all', sort: 'sla', done: 'filter_renamed' });
  expect(await name()).toBe('Мой срочный');
  const deleted = await redirectOf(() => deleteFilterAction(form({ filterId: mine, queue: 'all' })));
  expect(Object.fromEntries(deleted.searchParams)).toEqual({ queue: 'all', done: 'filter_deleted' });
  expect(await listFilters(staffCtx(f.l1))).toEqual([]);
  // Удалённый второй раз: filter_missing.
  expect((await redirectOf(() => deleteFilterAction(form({ filterId: mine })))).searchParams.get('error')).toBe('filter_missing');
});
