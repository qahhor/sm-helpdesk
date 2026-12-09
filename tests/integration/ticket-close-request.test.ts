import { expect, test } from 'vitest';
import { closeOnRequest, getAgentTicket, getTicket, listQueue, replyToTicket, requestClose } from '@/modules/hdt/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Просьба клиента закрыть обращение (аудит удобства 06.12.2026, К2; план UX4, решение 0317). ТЗ 7.2 не даёт клиенту
// закрыть открытое обращение (ответ владельца 09.12.2026): клиент просит, статус не меняется, сотрудник закрывает
// разрешёнными переходами с итогом "Вопрос снят клиентом".

const row = async (ticketId: string) =>
  (await pools.root.query(`select status, close_requested_on, resolution_type, closed_on from hdt_tickets where ticket_id = $1`, [ticketId])).rows[0] as {
    status: string;
    close_requested_on: Date | null;
    resolution_type: string | null;
    closed_on: Date | null;
  };
const setStatus = (ticketId: string, status: string) =>
  pools.root.query(`update hdt_tickets set status = $2, close_requested_on = null, visibility = 'org' where ticket_id = $1`, [ticketId, status]);
const audit = async (ticketId: string, action: string) =>
  (await pools.root.query(`select diff from hdc_audit_log where object_id = $1 and action = $2 order by created_on, audit_id`, [ticketId, action])).rows;
const statusEvents = async (ticketId: string) =>
  (await pools.root.query(`select payload from hdt_ticket_events where ticket_id = $1 and kind = 'status' order by created_on, event_id`, [ticketId])).rows.map((r) => r.payload);

test('автор просит закрыть открытое обращение: статус прежний, причина в переписке, строка журнала, повтор ничего не меняет', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  const author = await clientCtx(f.aUser);
  await setStatus(t.ticketId, 'in_progress');
  expect((await getTicket(author, String(t.number)))?.can).toMatchObject({ requestClose: true });
  await requestClose(author, { number: t.number, body: 'Разобрались сами, спасибо' });
  const after = await row(t.ticketId);
  expect(after.status).toBe('in_progress');
  expect(after.close_requested_on).not.toBeNull();
  const last = (await pools.root.query(`select author_id, author_type, body from hdt_ticket_messages where ticket_id = $1 order by created_on desc limit 1`, [t.ticketId])).rows[0];
  expect(last).toEqual({ author_id: f.aUser.userId, author_type: 'client', body: 'Разобрались сами, спасибо' });
  expect(await audit(t.ticketId, 'ticket.close_requested')).toHaveLength(1);
  const view = await getTicket(author, String(t.number));
  expect(view?.closeRequested).toBe(true);
  expect(view?.can).toMatchObject({ requestClose: false });
  // Повтор: просьба уже есть, ничего не меняется, второй строки журнала нет.
  await requestClose(author, { number: t.number });
  expect((await row(t.ticketId)).close_requested_on?.toISOString()).toBe(after.close_requested_on?.toISOString());
  expect(await audit(t.ticketId, 'ticket.close_requested')).toHaveLength(1);
  // Без причины: сообщения нет.
  const count = async () => Number((await pools.root.query(`select count(*) from hdt_ticket_messages where ticket_id = $1`, [t.ticketId])).rows[0].count);
  const messages = await count();
  await setStatus(t.ticketId, 'waiting_customer');
  await requestClose(author, { number: t.number });
  expect(await count()).toBe(messages);
  expect((await row(t.ticketId)).status).toBe('waiting_customer');
});

test('просят автор и администратор клиента, только у открытого и необъединённого обращения', async () => {
  const f = await seedTwoOrgs();
  // Обращение администратора клиента глазами рядового коллеги: просить он не может.
  const theirs = f.tickets.aPrivate;
  await setStatus(theirs.ticketId, 'in_progress');
  const colleague = await clientCtx(f.aUser);
  expect((await getTicket(colleague, String(theirs.number)))?.can).toMatchObject({ requestClose: false });
  await expect(requestClose(colleague, { number: theirs.number })).rejects.toMatchObject({ code: 'forbidden' });
  // Администратор клиента просит за автора.
  const mine = f.tickets.aOrg;
  await setStatus(mine.ticketId, 'new');
  await requestClose(await clientCtx(f.aAdmin), { number: mine.number });
  expect((await row(mine.ticketId)).close_requested_on).not.toBeNull();
  // Решённое и закрытое: просить нечего, у решённого есть "Решение подошло".
  for (const status of ['resolved', 'closed']) {
    await setStatus(mine.ticketId, status);
    await expect(requestClose(await clientCtx(f.aUser), { number: mine.number })).rejects.toMatchObject({ code: 'transition_refused' });
  }
  // Объединённое закрыто навсегда.
  await pools.root.query(`update hdt_tickets set status = 'closed', merged_into_id = $2 where ticket_id = $1`, [f.tickets.aMine.ticketId, mine.ticketId]);
  await expect(requestClose(await clientCtx(f.aUser), { number: f.tickets.aMine.number })).rejects.toMatchObject({ code: 'merged' });
  // Чужая организация не видна.
  await expect(requestClose(await clientCtx(f.aUser), { number: f.tickets.bOrg.number })).rejects.toMatchObject({ code: 'not_found' });
});

test('новое сообщение клиента отменяет просьбу; смена статуса сотрудником её очищает', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  const author = await clientCtx(f.aUser);
  await setStatus(t.ticketId, 'in_progress');
  await requestClose(author, { number: t.number });
  await replyToTicket(author, { number: t.number, body: 'Нет, проблема вернулась' });
  expect((await row(t.ticketId)).close_requested_on).toBeNull();
  await requestClose(author, { number: t.number });
  await pools.root.query(`update hdt_tickets set status = 'waiting_customer' where ticket_id = $1`, [t.ticketId]);
  expect((await row(t.ticketId)).close_requested_on).toBeNull();
});

test('страж базы: клиент ставит просьбу только текущим временем и только у открытого обращения, сотрудник не ставит её за клиента', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  await setStatus(t.ticketId, 'in_progress');
  // Время просьбы ставит база: клиент прислал старую дату, а записано текущее время.
  await asActor(pools.app, f.aUser.actor, (c) => c.query(`update hdt_tickets set close_requested_on = '2020-01-01' where ticket_id = $1`, [t.ticketId]));
  const stamped = (await row(t.ticketId)).close_requested_on as Date;
  expect(Date.now() - stamped.getTime()).toBeLessThan(60_000);
  // Повторная запись поверх стоящей просьбы отклоняется.
  await expect(asActor(pools.app, f.aUser.actor, (c) => c.query(`update hdt_tickets set close_requested_on = now() + interval '1 day' where ticket_id = $1`, [t.ticketId]))).rejects.toThrow(
    /просьб/,
  );
  // У решённого просьбу поставить нельзя.
  await setStatus(t.ticketId, 'resolved');
  await expect(asActor(pools.app, f.aUser.actor, (c) => c.query(`update hdt_tickets set close_requested_on = now() where ticket_id = $1`, [t.ticketId]))).rejects.toThrow(/просьб/);
  // Коллега без прав (не автор и не администратор клиента) просьбу поставить не может.
  await setStatus(f.tickets.aPrivate.ticketId, 'in_progress');
  await expect(
    asActor(pools.app, f.aUser.actor, (c) => c.query(`update hdt_tickets set close_requested_on = now() where ticket_id = $1`, [f.tickets.aPrivate.ticketId])),
  ).rejects.toThrow(/просьб/);
  // Сотрудник ставить просьбу за клиента не может, очистить может.
  await setStatus(t.ticketId, 'in_progress');
  await expect(asActor(pools.app, f.l1.actor, (c) => c.query(`update hdt_tickets set close_requested_on = now() where ticket_id = $1`, [t.ticketId]))).rejects.toThrow(/просьб/);
  // Новое обращение клиент создаёт без просьбы.
  await expect(
    asActor(pools.app, f.aUser.actor, (c) =>
      c.query(
        `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, close_requested_on)
         values ($1, $2, 'bug', 'minor', 'p3', 'org', 'Т', 'Описание', 'ru', 'portal', now())`,
        [f.orgA.orgId, f.aUser.userId],
      ),
    ),
  ).rejects.toThrow(/нельзя/);
});

test('сотрудник закрывает по просьбе из каждого открытого статуса разрешёнными переходами с итогом "Вопрос снят клиентом"', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  const author = await clientCtx(f.aUser);
  const l1 = staffCtx(f.l1);
  const chains: Record<string, string[]> = {
    new: ['new>in_progress', 'in_progress>resolved', 'resolved>closed'],
    in_progress: ['in_progress>resolved', 'resolved>closed'],
    waiting_customer: ['waiting_customer>in_progress', 'in_progress>resolved', 'resolved>closed'],
  };
  for (const [from, chain] of Object.entries(chains)) {
    await pools.root.query(`delete from hdt_ticket_events where ticket_id = $1 and kind = 'status'`, [t.ticketId]);
    await setStatus(t.ticketId, from);
    // Без просьбы клиента кнопка отказывает.
    await expect(closeOnRequest(l1, { number: t.number })).rejects.toMatchObject({ code: 'transition_refused' });
    await requestClose(author, { number: t.number });
    const ticket = await getAgentTicket(l1, String(t.number));
    expect(ticket?.closeRequestedOn).not.toBeNull();
    await closeOnRequest(l1, { number: t.number });
    const after = await row(t.ticketId);
    expect(after).toMatchObject({ status: 'closed', resolution_type: 'withdrawn', close_requested_on: null });
    expect(after.closed_on).not.toBeNull();
    expect((await statusEvents(t.ticketId)).map((p: { from: string; to: string }) => `${p.from}>${p.to}`), from).toEqual(chain);
  }
  // "В разработке" ставит вторая линия; оттуда цепочка через "Решено".
  await pools.root.query(`delete from hdt_ticket_events where ticket_id = $1 and kind = 'status'`, [t.ticketId]);
  await setStatus(t.ticketId, 'in_development');
  await requestClose(author, { number: t.number });
  await closeOnRequest(staffCtx(f.care), { number: t.number });
  expect((await statusEvents(t.ticketId)).map((p: { from: string; to: string }) => `${p.from}>${p.to}`)).toEqual(['in_development>resolved', 'resolved>closed']);
  // Клиенту не предлагают оценить: оценивать нечего.
  expect((await getTicket(author, String(t.number)))?.can).toMatchObject({ rate: false });
  // product только читает.
  await setStatus(t.ticketId, 'in_progress');
  await requestClose(author, { number: t.number });
  await expect(closeOnRequest(staffCtx(await staffWithRole('product')), { number: t.number })).rejects.toMatchObject({ code: 'forbidden' });
});

test('очередь показывает пометку "клиент просит закрыть"', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  await setStatus(t.ticketId, 'in_progress');
  await requestClose(await clientCtx(f.aUser), { number: t.number });
  const list = await listQueue(staffCtx(f.l1), { queue: 'all', q: `SUP-${t.number}` });
  expect(list.items.find((r) => r.number === t.number)?.closeRequested).toBe(true);
});
