import { expect, test } from 'vitest';
import { deleteFilter, getAgentTicket, listFilters, listQueue, listUnidentified, nextInQueue, QUEUE_KEYS, queueCounts, queueSidebar, renameFilter, saveFilter } from '@/modules/hdt/api';
import { ensureServiceOrg, SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Очереди, поиск и сохранённые фильтры рабочего места (FR-AG-01, 10, 14, 18, UX-A-08, 09; план M3, задача 5).

const numbers = (items: { number: number }[]) => items.map((i) => i.number);
const set = (ticketId: string, change: string, params: unknown[] = []) => pools.root.query(`update hdt_tickets set ${change} where ticket_id = $1`, [ticketId, ...params]);

test('очереди FR-AG-01: по статусу, исполнителю, линии и сроку', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  await set(t.aOrg.ticketId, `status = 'in_progress', assignee_id = $2`, [f.l1.userId]);
  await set(t.aPrivate.ticketId, `status = 'in_progress', queue = 'l2'`);
  await set(t.aMine.ticketId, `status = 'waiting_customer'`);
  await set(t.bOrg.ticketId, `status = 'in_development'`);
  await set(t.bPrivate.ticketId, `first_response_due_on = now() - interval '5 minutes'`);
  const queue = async (name: string) => numbers((await listQueue(l1, { queue: name })).items);
  expect(await queue('new')).toEqual([t.bPrivate.number]);
  expect(await queue('mine')).toEqual([t.aOrg.number]);
  expect(await queue('l2')).toEqual([t.aPrivate.number]);
  expect(await queue('waiting')).toEqual([t.aMine.number]);
  expect(await queue('development')).toEqual([t.bOrg.number]);
  expect(await queue('breached')).toEqual([t.bPrivate.number]);
  expect((await queue('all')).sort()).toEqual([t.aOrg, t.aPrivate, t.aMine, t.bOrg, t.bPrivate].map((x) => x.number).sort());
  // Решённое и закрытое не нарушают срок, даже если он в прошлом.
  await set(t.bPrivate.ticketId, `status = 'in_progress'`);
  await set(t.bPrivate.ticketId, `status = 'resolved'`);
  expect(await queue('breached')).toEqual([]);
});

test('по умолчанию ближайший срок первым, "клиент ждёт дольше всего" по client_waiting_since', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  await set(t.aOrg.ticketId, `first_response_due_on = now() + interval '3 hours', client_waiting_since = now() - interval '10 minutes'`);
  await set(t.aPrivate.ticketId, `first_response_due_on = now() + interval '9 minutes', client_waiting_since = now() - interval '1 minute'`);
  await set(t.aMine.ticketId, `first_response_due_on = now() + interval '41 minutes', client_waiting_since = now() - interval '2 hours'`);
  // После первого ответа сортируется по сроку решения.
  await set(t.bOrg.ticketId, `first_responded_on = now(), first_response_due_on = now() - interval '1 day', resolution_due_on = now() + interval '1 hour', client_waiting_since = null`);
  await set(t.bPrivate.ticketId, `first_response_due_on = null, client_waiting_since = null`);
  expect(numbers((await listQueue(l1, { queue: 'all' })).items)).toEqual([t.aPrivate.number, t.aMine.number, t.bOrg.number, t.aOrg.number, t.bPrivate.number]);
  expect(numbers((await listQueue(l1, { queue: 'all', sort: 'client_waiting' })).items).slice(0, 3)).toEqual([t.aMine.number, t.aOrg.number, t.aPrivate.number]);
  // Состояние срока у строки: спокойно, скоро, нарушен (UX-A-08).
  const row = (await listQueue(l1, { queue: 'all' })).items.find((i) => i.number === t.aPrivate.number);
  expect(row?.slaPhase).toMatch(/calm|soon/);
  await set(t.aPrivate.ticketId, `first_response_due_on = now() - interval '1 minute'`);
  expect((await listQueue(l1, { queue: 'all' })).items.find((i) => i.number === t.aPrivate.number)?.slaPhase).toBe('breached');
});

test('поиск по номеру, тексту, названию организации, ИНН, имени и адресу автора', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  await pools.root.query(`update hdu_organizations set inn = '305112233' where org_id = $1`, [f.orgB.orgId]);
  await pools.root.query(`update auth."user" set email = 'alisher@acme.example', "emailVerified" = true where id = $1`, [f.aUser.userId]);
  const search = async (q: string) => numbers((await listQueue(l1, { queue: 'all', q })).items).sort();
  expect(await search(`SUP-${t.bOrg.number}`)).toEqual([t.bOrg.number]);
  expect(await search('накладная не проводится')).toEqual([t.bOrg.number]);
  expect(await search('Globex')).toEqual([t.bOrg.number, t.bPrivate.number].sort());
  expect(await search('305112233')).toEqual([t.bOrg.number, t.bPrivate.number].sort());
  expect(await search('Алишер')).toEqual([t.aOrg.number, t.aMine.number].sort());
  expect(await search('alisher@acme')).toEqual([t.aOrg.number, t.aMine.number].sort());
  expect(await search('ничего такого нет')).toEqual([]);
  // Знаки шаблона LIKE ищутся как текст.
  expect(await search('%')).toEqual([]);
});

test('отложенное скрыто из рабочих очередей до своего времени, в "Все" и "Мои" видно с отметкой', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  await set(t.bPrivate.ticketId, `snoozed_until = now() + interval '1 hour', assignee_id = $2`, [f.l1.userId]);
  expect(numbers((await listQueue(l1, { queue: 'new' })).items)).not.toContain(t.bPrivate.number);
  const inAll = (await listQueue(l1, { queue: 'all' })).items.find((i) => i.number === t.bPrivate.number);
  expect(inAll?.snoozedUntil).not.toBeNull();
  expect(numbers((await listQueue(l1, { queue: 'mine' })).items)).toContain(t.bPrivate.number);
  // Время прошло: обращение снова в рабочей очереди.
  await set(t.bPrivate.ticketId, `snoozed_until = now() - interval '1 minute'`);
  expect(numbers((await listQueue(l1, { queue: 'new' })).items)).toContain(t.bPrivate.number);
});

test('счётчики совпадают со списками', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  await set(f.tickets.aOrg.ticketId, `status = 'waiting_customer', assignee_id = $2`, [f.l1.userId]);
  await set(f.tickets.bOrg.ticketId, `queue = 'l2'`);
  const counts = await queueCounts(l1);
  for (const queue of ['new', 'mine', 'l2', 'waiting', 'development', 'breached'] as const)
    expect(counts[queue], queue).toBe((await listQueue(l1, { queue })).items.length);
  // У очереди "Все" счётчика нет: её число равно размеру базы (аудит 23.11.2026, находка P2).
  expect(counts.all).toBeNull();
});

test('SRCH1: панель учитывает доступ к линиям и фильтрам, отложенные, решённые и неопознанные обращения', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  const sales = staffCtx(await staffWithRole('sales'));
  await set(f.tickets.aOrg.ticketId, `queue = 'sales', status = 'waiting_customer', first_response_breached_on = now()`);
  await set(f.tickets.aPrivate.ticketId, `queue = 'l2', snoozed_until = now() + interval '1 day', assignee_id = $2`, [f.l1.userId]);
  await set(f.tickets.aMine.ticketId, `status = 'in_progress', assignee_id = $2`, [f.l1.userId]);
  await ensureServiceOrg();
  await set(f.tickets.aMine.ticketId, `status = 'resolved', org_id = $2`, [SERVICE_ORG_ID]);
  await set(f.tickets.bOrg.ticketId, `ai_state = 'handed_off'`);
  const mine = await saveFilter(l1, { name: 'Мои', query: { queue: 'mine', sort: 'sla' }, isShared: false });
  for (const ctx of [l1, sales, staffCtx(f.care)]) {
    const panel = await queueSidebar(ctx);
    expect(panel.filters).toEqual(await listFilters(ctx));
    expect(panel.filters.map(filter => filter.filterId)).toEqual(ctx === l1 ? [mine] : []);
    expect(panel.unidentified).toBe(1);
    expect(panel.unidentified).toBe((await listUnidentified(ctx)).count);
    for (const queue of QUEUE_KEYS) {
      const expected = queue === 'all' || queue === 'ai_waiting' ? null : (await listQueue(ctx, { queue })).items.length;
      expect(panel.counts[queue], `${ctx.actor.staffRole}/${queue}`).toBe(expected);
    }
    if (ctx === l1) expect(panel.counts).toMatchObject({ mine: 2, sales: 0, l2: 0, after_ai: 1, waiting: 0 });
    if (ctx === sales) expect(panel.counts).toMatchObject({ sales: 1, new: 0, waiting: 1, breached: 1 });
  }
});

test('сохранённый фильтр: свой виден только мне, общий всем сотрудникам, клиенту ничего', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  const care = staffCtx(f.care);
  await saveFilter(l1, { name: 'Мои P1', query: { queue: 'mine', sort: 'sla', q: 'P1' }, isShared: false });
  await saveFilter(l1, { name: 'Склад', query: { queue: 'all', sort: 'client_waiting', q: 'склад' }, isShared: true });
  expect((await listFilters(l1)).map((x) => x.name).sort()).toEqual(['Мои P1', 'Склад']);
  expect((await listFilters(care)).map((x) => x.name)).toEqual(['Склад']);
  // Чужой фильтр удалить нельзя, свой можно.
  const shared = (await listFilters(care))[0];
  await expect(deleteFilter(care, shared?.filterId)).rejects.toMatchObject({ code: 'not_found' });
  await deleteFilter(l1, shared?.filterId);
  expect((await listFilters(care)).map((x) => x.name)).toEqual([]);
  // Клиенту не видно ни одного фильтра даже прямым запросом.
  expect((await asActor(pools.app, f.aAdmin.actor, (c) => c.query('select 1 from hdt_saved_filters'))).rows).toEqual([]);
  await expect(saveFilter(l1, { name: '', query: { queue: 'all' }, isShared: false })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('"Отправить и к следующему": следующее обращение той же очереди и сортировки, после последнего пусто (FR-AG-17)', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  for (const ticket of [t.aOrg, t.aMine, t.bOrg]) await set(ticket.ticketId, `status = 'in_progress', assignee_id = $2`, [f.l1.userId]);
  const mine = numbers((await listQueue(l1, { queue: 'mine', sort: 'updated' })).items);
  expect(mine).toHaveLength(3);
  expect(await nextInQueue(l1, { queue: 'mine', sort: 'updated', afterNumber: mine[0] })).toBe(mine[1]);
  expect(await nextInQueue(l1, { queue: 'mine', sort: 'updated', afterNumber: mine[1] })).toBe(mine[2]);
  expect(await nextInQueue(l1, { queue: 'mine', sort: 'updated', afterNumber: mine[2] })).toBeNull();
  // Текущего в очереди уже нет (ответ увёл его из "Новых"): берётся первое другое.
  expect(await nextInQueue(l1, { queue: 'mine', sort: 'updated', afterNumber: t.bPrivate.number })).toBe(mine[0]);
  // Поиск по одному номеру не ведёт к обращению за пределами отфильтрованного списка.
  expect(await nextInQueue(l1, { queue: 'mine', sort: 'updated', q: `SUP-${mine[0]}`, afterNumber: mine[0] })).toBeNull();
  // Строка поиска короче предела не фильтрует: переход идёт по очереди без поиска, а не молча останавливается (решение 0255).
  expect(await nextInQueue(l1, { queue: 'mine', sort: 'updated', q: 'a', afterNumber: mine[0] })).toBe(mine[1]);
});

test('срок был нарушен (аудит 06.12.2026, С3): после понижения приоритета строка и обращение помнят нарушение, новый срок рядом', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  // P1 нарушил срок первого ответа, затем понижен до P4: новый срок впереди, отметка нарушения осталась.
  await set(t.aOrg.ticketId, `status = 'in_progress', priority = 'p4', first_response_breached_on = now() - interval '2 hours', first_response_due_on = now() + interval '3 days'`);
  await set(t.aPrivate.ticketId, `status = 'in_progress', first_response_due_on = now() + interval '3 days'`);
  const items = (await listQueue(l1, { queue: 'all' })).items;
  const lowered = items.find((i) => i.number === t.aOrg.number);
  const clean = items.find((i) => i.number === t.aPrivate.number);
  expect(lowered).toMatchObject({ wasBreached: true, overdue: false });
  expect(lowered?.slaPhase).not.toBe('breached');
  expect(clean?.wasBreached).toBe(false);
  // Очередь "Срок нарушен" и отчёт считают его так же.
  expect(numbers((await listQueue(l1, { queue: 'breached' })).items)).toContain(t.aOrg.number);
  expect((await getAgentTicket(l1, String(t.aOrg.number)))?.sla.wasBreached).toBe(true);
  expect((await getAgentTicket(l1, String(t.aPrivate.number)))?.sla.wasBreached).toBe(false);
  // У решённого признака нет: значок срока у него не показывается.
  await set(t.aOrg.ticketId, `status = 'resolved'`);
  expect((await listQueue(l1, { queue: 'all' })).items.find((i) => i.number === t.aOrg.number)?.wasBreached).toBe(false);
});

// --- UX8-б, Р-9: организация в отборе, тег и организация в сохранённом списке, переименование (план UX8, решение 4) ---

test('отбор по организации: только её обращения, вместе с остальным отбором; клиенту чужая организация не открывается', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets;
  const l1 = staffCtx(f.l1);
  const list = async (input: Record<string, unknown>) => numbers((await listQueue(l1, { queue: 'all', ...input })).items).sort();
  expect(await list({ org: f.orgB.orgId })).toEqual([t.bOrg.number, t.bPrivate.number].sort());
  expect(await list({ org: f.orgA.orgId })).toEqual([t.aOrg.number, t.aPrivate.number, t.aMine.number].sort());
  await set(t.bOrg.ticketId, `priority = 'p1'`);
  await set(t.bPrivate.ticketId, `priority = 'p3'`);
  expect(await list({ org: f.orgB.orgId, priority: 'p1' })).toEqual([t.bOrg.number]);
  // Поиск и организация соединяются через "и": название другой организации в поиске ничего не добавляет.
  expect(await list({ org: f.orgA.orgId, q: 'Globex' })).toEqual([]);
  // Счётчики статусов тоже в пределах организации.
  const counted = await listQueue(l1, { queue: 'all', org: f.orgB.orgId }, { statusCounts: true });
  expect(Object.values(counted.statusCounts ?? {}).reduce((sum, n) => sum + n, 0)).toBe(2);
  expect(await list({ org: '01a20ab0-3c68-79e2-a4ae-1a2ec7e60c17' })).toEqual([]);
  await expect(listQueue(l1, { queue: 'all', org: 'acme' })).rejects.toMatchObject({ code: 'invalid_input' });
  // "Следующее обращение" идёт по той же организации.
  await set(t.bOrg.ticketId, `first_response_due_on = now() + interval '1 hour'`);
  await set(t.bPrivate.ticketId, `first_response_due_on = now() + interval '2 hours'`);
  await set(t.aOrg.ticketId, `first_response_due_on = now() + interval '90 minutes'`);
  expect(await nextInQueue(l1, { queue: 'all', org: f.orgB.orgId, afterNumber: t.bOrg.number })).toBe(t.bPrivate.number);
  // Организация из адреса только сужает видимое сотруднику: у клиента политики RLS не отдают обращения чужой организации.
  const foreign = await asActor(pools.app, f.aAdmin.actor, (c) => c.query('select 1 from hdt_tickets where org_id = $1', [f.orgB.orgId]));
  expect(foreign.rows).toEqual([]);
});

test('сохранённый список хранит тег и организацию, переименовать можно только свой', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  const care = staffCtx(f.care);
  const tag = '01a20ab0-3c68-79e2-a4ae-1a2ec7e60c17';
  const mine = await saveFilter(l1, { name: 'Globex P1', query: { queue: 'all', sort: 'sla', tag, org: f.orgB.orgId, priority: 'p1' }, isShared: true });
  const saved = (await listFilters(l1)).find((x) => x.filterId === mine);
  expect(saved?.query).toMatchObject({ queue: 'all', sort: 'sla', tag, org: f.orgB.orgId, priority: 'p1' });
  await expect(saveFilter(l1, { name: 'Плохой', query: { queue: 'all', org: 'acme' }, isShared: false })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveFilter(l1, { name: 'Плохой', query: { queue: 'all', tag: 'red' }, isShared: false })).rejects.toMatchObject({ code: 'invalid_input' });

  await renameFilter(l1, { filterId: mine, name: '  Globex срочные  ' });
  expect((await listFilters(care)).find((x) => x.filterId === mine)).toMatchObject({ name: 'Globex срочные', isMine: false });
  // Условия списка при переименовании не меняются.
  expect((await listFilters(l1)).find((x) => x.filterId === mine)?.query).toMatchObject({ tag, org: f.orgB.orgId });
  // Чужой общий список переименовать нельзя: чужой и несуществующий неразличимы.
  await expect(renameFilter(care, { filterId: mine, name: 'Чужое' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(renameFilter(care, { filterId: '01a20ab0-3c68-79e2-a4ae-1a2ec7e60c17', name: 'Нет' })).rejects.toMatchObject({ code: 'not_found' });
  expect((await listFilters(l1)).find((x) => x.filterId === mine)?.name).toBe('Globex срочные');
  await expect(renameFilter(l1, { filterId: mine, name: ' ' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(renameFilter(l1, { filterId: mine, name: 'x'.repeat(81) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(renameFilter(l1, { filterId: 'bad', name: 'Имя' })).rejects.toMatchObject({ code: 'invalid_input' });
  // Клиент не меняет списки даже прямым запросом.
  const update = await asActor(pools.app, f.aAdmin.actor, (c) => c.query(`update hdt_saved_filters set name = 'взлом' where filter_id = $1`, [mine]));
  expect(update.rowCount).toBe(0);
});
