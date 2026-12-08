import { expect, test } from 'vitest';
import { listQueue, nextInQueue, saveFilter, listFilters } from '@/modules/hdt/api';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Отбор в очередях по приоритету, статусу, исполнителю и каналу (UX-A-09; решение 0296, п. 11; план U1, решения 6 и
// 10; решение 0303). Отбор серверный и только сужает очередь: условие очереди, политики RLS и права сотрудника те же.

const numbers = (items: { number: number }[]) => items.map((i) => i.number).sort((a, b) => a - b);
const sorted = (...values: number[]) => [...values].sort((a, b) => a - b);
const set = (ticketId: string, change: string, params: unknown[] = []) => pools.root.query(`update hdt_tickets set ${change} where ticket_id = $1`, [ticketId, ...params]);

async function seeded() {
  const f = await seedTwoOrgs();
  const t = f.tickets;
  await set(t.aOrg.ticketId, `priority = 'p1', status = 'in_progress', assignee_id = $2, source = 'telegram'`, [f.l1.userId]);
  await set(t.bOrg.ticketId, `priority = 'p1', assignee_id = $2`, [f.care.userId]);
  await set(t.aMine.ticketId, `priority = 'p4', status = 'waiting_customer', source = 'email'`);
  await set(t.bPrivate.ticketId, `status = 'in_progress', resolution_due_on = now() + interval '2 hours'`);
  await set(t.bPrivate.ticketId, `status = 'resolved'`);
  return f;
}

test('отбор по приоритету, статусу, исполнителю и каналу, вместе и по одному', async () => {
  const f = await seeded();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  const all = async (input: Record<string, unknown>) => numbers((await listQueue(l1, { queue: 'all', ...input })).items);
  expect(await all({ priority: 'p1' })).toEqual(sorted(t.aOrg.number, t.bOrg.number));
  expect(await all({ priority: 'p1', status: 'in_progress' })).toEqual([t.aOrg.number]);
  expect(await all({ status: 'resolved' })).toEqual([t.bPrivate.number]);
  expect(await all({ channel: 'telegram' })).toEqual([t.aOrg.number]);
  expect(await all({ channel: 'email', priority: 'p4' })).toEqual([t.aMine.number]);
  // "Мои": исполнитель берётся из актора, а не из адреса.
  expect(await all({ assignee: 'me' })).toEqual([t.aOrg.number]);
  expect(await all({ assignee: f.care.userId })).toEqual([t.bOrg.number]);
  expect(await all({ assignee: 'none' })).toEqual(sorted(t.aPrivate.number, t.aMine.number, t.bPrivate.number));
  // Отбор работает и при листании по ключу (сортировка по последнему изменению).
  expect(await all({ sort: 'updated', priority: 'p1' })).toEqual(sorted(t.aOrg.number, t.bOrg.number));
});

test('отбор только сужает очередь: условие очереди остаётся, чужой исполнитель и клиент ничего лишнего не открывают', async () => {
  const f = await seeded();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  const queue = async (input: Record<string, unknown>) => numbers((await listQueue(l1, input)).items);
  // "Мои" с отбором по другому исполнителю: пусто, а не его обращения.
  expect(await queue({ queue: 'mine', assignee: f.care.userId })).toEqual([]);
  expect(await queue({ queue: 'mine' })).toEqual([t.aOrg.number]);
  // "Новые" с отбором по статусу "В работе" и "Решено": пусто, отбор не добавляет строк вне очереди.
  expect(await queue({ queue: 'new', status: 'in_progress' })).toEqual([]);
  expect(await queue({ queue: 'new', status: 'resolved' })).toEqual([]);
  expect(await queue({ queue: 'waiting', priority: 'p1' })).toEqual([]);
  // Идентификатор клиента в отборе исполнителя: обращений нет (клиент не бывает исполнителем), ошибки тоже.
  expect(await queue({ queue: 'all', assignee: f.aUser.userId })).toEqual([]);
  // Неверные значения отбора отклоняет схема входа.
  for (const bad of [{ priority: 'urgent' }, { status: 'open' }, { assignee: 'admin' }, { channel: 'fax' }])
    await expect(listQueue(l1, { queue: 'all', ...bad })).rejects.toMatchObject({ code: 'invalid_input' });
  // Роль "только чтение" (product) видит ту же очередь с тем же отбором: отбор не меняет прав.
  const product = staffCtx(await staffWithRole('product'));
  expect(numbers((await listQueue(product, { queue: 'all', priority: 'p1' })).items)).toEqual(sorted(t.aOrg.number, t.bOrg.number));
  // "Мои" у product: его собственные назначения (их нет), а не чужие.
  expect(numbers((await listQueue(product, { queue: 'all', assignee: 'me' })).items)).toEqual([]);
});

test('счётчики статусов: в пределах очереди и остальных отборов, без отбора по самому статусу', async () => {
  const f = await seeded();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  const withCounts = await listQueue(l1, { queue: 'all', priority: 'p1' }, { statusCounts: true });
  expect(withCounts.statusCounts).toEqual({ in_progress: 1, new: 1 });
  // Выбранный статус не сужает счётчики: по ним можно перейти на соседний статус.
  const filtered = await listQueue(l1, { queue: 'all', priority: 'p1', status: 'new' }, { statusCounts: true });
  expect(numbers(filtered.items)).toEqual([t.bOrg.number]);
  expect(filtered.statusCounts).toEqual({ in_progress: 1, new: 1 });
  // Счётчики не выходят за условие очереди: в "Новых" нет решённых и взятых в работу.
  const fresh = await listQueue(l1, { queue: 'new' }, { statusCounts: true });
  expect(Object.keys(fresh.statusCounts ?? {})).toEqual(['new']);
  expect(fresh.statusCounts?.new).toBe(fresh.items.length);
  // Без просьбы счётчики не считаются.
  expect((await listQueue(l1, { queue: 'all' })).statusCounts).toBeNull();
});

test('"к следующему" идёт по той же очереди с тем же отбором, сохранённый список хранит отбор', async () => {
  const f = await seeded();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  await set(t.aPrivate.ticketId, `priority = 'p1'`);
  const order = numbers((await listQueue(l1, { queue: 'all', priority: 'p1', sort: 'updated' })).items);
  expect(order).toEqual(sorted(t.aOrg.number, t.bOrg.number, t.aPrivate.number));
  const rows = (await listQueue(l1, { queue: 'all', priority: 'p1', sort: 'updated' })).items.map((row) => row.number);
  const next = await nextInQueue(l1, { queue: 'all', sort: 'updated', priority: 'p1', afterNumber: rows[0] });
  expect(next).toBe(rows[1]);
  // Обращение вне отбора не становится следующим.
  expect([t.aMine.number, t.bPrivate.number]).not.toContain(await nextInQueue(l1, { queue: 'all', sort: 'updated', priority: 'p1', afterNumber: rows[1] }));
  await saveFilter(l1, { name: 'P1 в Telegram', query: { queue: 'all', priority: 'p1', channel: 'telegram', assignee: 'me' }, isShared: false });
  expect((await listFilters(l1)).find((x) => x.name === 'P1 в Telegram')?.query).toMatchObject({ queue: 'all', priority: 'p1', channel: 'telegram', assignee: 'me' });
  await expect(saveFilter(l1, { name: 'плохой', query: { queue: 'all', priority: 'p9' }, isShared: false })).rejects.toMatchObject({ code: 'invalid_input' });
});
