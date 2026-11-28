import { expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { replyToTicket } from '@/modules/hdt/api';
import { clientCtx, staffWithRole } from '../helpers/auth';
import { asActor, pools } from '../helpers/db';
import { seedTwoOrgs } from './fixture';

// Права сотрудников по ролям (ТЗ 5.2, 5.3, 10.3; план M3, задача 4): строки "нет" обеспечивает база.

const run = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params)).then((r) => r.rowCount);
const rows = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params)).then((r) => r.rows);
const waitingSince = (ticketId: string) =>
  pools.root.query(`select client_waiting_since from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0].client_waiting_since as Date | null);

test('product читает обращения, сообщения и заметки, но не меняет ничего (row-level security)', async () => {
  const f = await seedTwoOrgs();
  const product = (await staffWithRole('product')).actor;
  const t = f.tickets.aOrg;
  expect((await rows(product, 'select 1 from hdt_tickets')).length).toBe(5);
  expect((await rows(product, 'select 1 from hdt_ticket_messages where ticket_id = $1 and is_internal', [t.ticketId])).length).toBe(1);
  // Ни одной записи: ни обращения, ни сообщения, ни события, ни подписки, ни вложения.
  expect(await run(product, `update hdt_tickets set priority = 'p1' where ticket_id = $1`, [t.ticketId])).toBe(0);
  for (const sql of [
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'x', true)`,
    `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, actor_id, is_internal) values ($1, $2, 'priority', 'staff', $3, true)`,
    `insert into hdt_ticket_watchers (org_id, ticket_id, user_id, source) values ($1, $2, $3, 'manual')`,
  ])
    await expect(run(product, sql, [f.orgA.orgId, t.ticketId, product.type === 'staff' ? product.userId : '']), sql).rejects.toThrow(/row-level security/);
  // Первая линия те же записи делает.
  expect(await run(f.l1.actor, `update hdt_tickets set priority = 'p1' where ticket_id = $1`, [t.ticketId])).toBe(1);
  expect(
    await run(f.l1.actor, `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'x', true)`, [
      f.orgA.orgId,
      t.ticketId,
      f.l1.userId,
    ]),
  ).toBe(1);
});

test('сотрудник не меняет организацию, автора, номер, канал и оценку обращения (42501)', async () => {
  const f = await seedTwoOrgs();
  const set = (change: string) => run(f.l1.actor, `update hdt_tickets set ${change} where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  for (const change of [
    `org_id = '${f.orgB.orgId}'`,
    `author_id = '${f.bUser.userId}'`,
    `number = 999999`,
    `created_on = now() - interval '1 year'`,
    `source = 'email'`,
    `csat_score = 5`,
    `csat_comment = 'за клиента'`,
    `last_client_message_on = now()`,
    `client_waiting_since = now() - interval '1 day'`,
  ])
    await expect(set(change), change).rejects.toThrow(/нельзя/);
  // Рабочие колонки сотрудник меняет; "клиент ждёт с" может только снять (ответил клиенту).
  expect(await set(`status = 'in_progress', priority = 'p2', assignee_id = '${f.l1.userId}', queue = 'l2'`)).toBe(1);
  expect(await set(`client_waiting_since = null`)).toBe(1);
});

test('client_waiting_since ставит база: при создании и сообщении клиента; заметка и смена статуса не трогают', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  // Обращения набора созданы суперпользователем: отметка ставится при вставке любым актором.
  const created = await waitingSince(t.ticketId);
  expect(created).not.toBeNull();
  await pools.root.query(`update hdt_tickets set client_waiting_since = null where ticket_id = $1`, [t.ticketId]);
  await replyToTicket(await clientCtx(f.aUser), { number: t.number, body: 'Ещё подробности', attachmentIds: [] });
  const afterReply = await waitingSince(t.ticketId);
  expect(afterReply).not.toBeNull();
  // Второе сообщение клиента без ответа не сдвигает отметку: ждёт он с первого.
  await replyToTicket(await clientCtx(f.aUser), { number: t.number, body: 'И ещё', attachmentIds: [] });
  expect((await waitingSince(t.ticketId))?.toISOString()).toBe(afterReply?.toISOString());
  // Заметка и смена статуса сотрудником отметку не трогают.
  await run(f.l1.actor, `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'заметка', true)`, [
    f.orgA.orgId,
    t.ticketId,
    f.l1.userId,
  ]);
  await run(f.l1.actor, `update hdt_tickets set status = 'in_progress' where ticket_id = $1`, [t.ticketId]);
  expect((await waitingSince(t.ticketId))?.toISOString()).toBe(afterReply?.toISOString());
  // Клиент сам отметку не ставит и не снимает.
  await expect(run(f.aUser.actor, `update hdt_tickets set client_waiting_since = null where ticket_id = $1`, [t.ticketId])).rejects.toThrow(/нельзя/);
});

test('клиент не видит событий приоритета, исполнителя, линии, типа, модуля и отложения: база не даёт записать их видимыми', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  for (const kind of ['priority', 'assignee', 'queue', 'due', 'type', 'module', 'snooze'])
    await expect(
      run(f.l1.actor, `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, actor_id, is_internal) values ($1, $2, $3, 'staff', $4, false)`, [
        f.orgA.orgId,
        t.ticketId,
        kind,
        f.l1.userId,
      ]),
      kind,
    ).rejects.toThrow(/hdt_ticket_events_c3|check constraint/);
  // Внутренними они пишутся, клиент их не видит; статус клиенту виден.
  for (const [kind, internal] of [
    ['priority', true],
    ['status', false],
  ] as const)
    await run(f.l1.actor, `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, actor_id, is_internal) values ($1, $2, $3, 'staff', $4, $5)`, [
      f.orgA.orgId,
      t.ticketId,
      kind,
      f.l1.userId,
      internal,
    ]);
  const seen = (await rows(f.aUser.actor, `select kind from hdt_ticket_events where ticket_id = $1 order by kind`, [t.ticketId])).map((r) => r.kind);
  expect(seen).toEqual(['created', 'status']);
});

test('повтор отправки (план W9, задача 1b): только admin, только failed без приёма сервисом -> queued с нулём попыток, другие колонки не меняются', async () => {
  const f = await seedTwoOrgs();
  const payload = JSON.stringify({ template: 'ticket_reply', number: 1, title: 'x', url: '/tickets' });
  const put = async (status: string, sentOn: boolean) =>
    (
      await pools.root.query(
        `insert into hdn_outbox (ticket_id, channel, recipient_kind, recipient_user_id, template, payload, status, attempts, last_error, sent_on, external_id)
         values ($1, 'email', 'user', $2, 'ticket_reply', $3, $4, 6, 'код 503', case when $5 then now() end, case when $5 then gen_random_uuid()::text end) returning outbox_id`,
        [f.tickets.aOrg.ticketId, f.aUser.userId, payload, status, sentOn],
      )
    ).rows[0].outbox_id as string;
  const state = (id: string) => pools.root.query(`select status, attempts, template, recipient, payload, last_error from hdn_outbox where outbox_id = $1`, [id]).then((r) => r.rows[0]);
  const failed = await put('failed', false);
  const before = await state(failed);
  const requeue = `update hdn_outbox set status = 'queued', attempts = 0, next_attempt_on = now() where outbox_id = $1`;
  const admin = f.adminStaff.actor;

  // Не admin: ни один сотрудник, клиент и AI-сотрудник строку не видят для изменения.
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product'] as const) expect(await run((await staffWithRole(role)).actor, requeue, [failed]), role).toBe(0);
  expect(await run(f.l1.actor, requeue, [failed])).toBe(0);
  expect(await run(f.aUser.actor, requeue, [failed])).toBe(0);
  expect(await state(failed)).toEqual(before);

  // admin: другой статус или попытки не ноль не проходят проверку политики.
  for (const change of [`status = 'sent', attempts = 0`, `status = 'delivered', attempts = 0`, `status = 'skipped', attempts = 0`, `status = 'queued', attempts = 3`, `status = 'failed', attempts = 0`])
    await expect(run(admin, `update hdn_outbox set ${change} where outbox_id = $1`, [failed]), change).rejects.toThrow(/row-level security/);
  // admin: другие колонки не меняются даже вместе с разрешённым переходом.
  for (const change of [
    `template = 'ticket_created'`,
    `payload = '{"template":"ticket_reply","body":"подмена"}'`,
    `recipient = 'attacker@evil.example'`,
    `recipient_user_id = '${f.bUser.userId}'`,
    `ticket_id = '${f.tickets.bOrg.ticketId}'`,
    `channel = 'telegram'`,
    `locale = 'en'`,
    `external_id = 'x'`,
    `last_error = null`,
    `sent_on = now()`,
    `created_on = now() - interval '1 day'`,
  ])
    await expect(run(admin, `update hdn_outbox set status = 'queued', attempts = 0, ${change} where outbox_id = $1`, [failed]), change).rejects.toThrow(/при повторе отправки меняются только/);
  expect(await state(failed)).toEqual(before);

  // admin: строка не в failed или уже принятая сервисом (отказ, жалоба) не меняется.
  for (const [status, sentOn] of [['queued', false], ['sent', true], ['delivered', true], ['skipped', false], ['failed', true]] as const) {
    const id = await put(status, sentOn);
    expect(await run(admin, requeue, [id]), `${status} ${sentOn}`).toBe(0);
  }

  // admin: время попытки не дальше минуты от текущего момента (миграция 0139, решение 0186).
  for (const when of [`now() + interval '2 minutes'`, `'2100-01-01'`])
    await expect(run(admin, `update hdn_outbox set status = 'queued', attempts = 0, next_attempt_on = ${when} where outbox_id = $1`, [failed]), when).rejects.toThrow(/время попытки/);
  // admin: письмо старше 7 суток и строка Telegram, вместо которой уже ушло запасное письмо, не повторяются.
  const old = await put('failed', false);
  const client = await pools.root.connect();
  try {
    // Время создания ставит триггер отметок: правка мимо триггеров.
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`update hdn_outbox set created_on = now() - interval '8 days' where outbox_id = $1`, [old]);
    await client.query('commit');
  } finally {
    client.release();
  }
  await expect(run(admin, requeue, [old])).rejects.toThrow(/старше 7 суток/);
  const telegram = await put('failed', false);
  await pools.root.query(`update hdn_outbox set channel = 'telegram' where outbox_id = $1`, [telegram]);
  const fallback = await put('sent', true);
  await pools.root.query(`update hdn_outbox set fallback_for = $1 where outbox_id = $2`, [telegram, fallback]);
  await expect(run(admin, requeue, [telegram])).rejects.toThrow(/запасное письмо/);
  expect(await state(failed)).toEqual(before);

  // Разрешённый переход.
  expect(await run(admin, requeue, [failed])).toBe(1);
  expect(await state(failed)).toMatchObject({ status: 'queued', attempts: 0, template: 'ticket_reply', last_error: 'код 503' });
  // Уже в очереди: второй раз admin строку не меняет; система по-прежнему ведёт отправку.
  expect(await run(admin, requeue, [failed])).toBe(0);
  expect(await run({ type: 'system', job: 'outbox.dispatch' }, `update hdn_outbox set status = 'sent', attempts = 1, sent_on = now(), last_error = null where outbox_id = $1`, [failed])).toBe(1);
});

test('признак и итог черновика проблемы (план W9, задача 3; миграция 0138): сотрудник их не задаёт при вставке и не правит, итог ставится только выходом из черновика', async () => {
  const f = await seedTwoOrgs();
  const care = (await staffWithRole('care')).actor;
  const insert = (actor: Actor, columns: string, values: string) =>
    asActor(pools.app, actor, (c) => c.query(`insert into hdp_problems (internal_title, status${columns}) values ('Проблема'${values}) returning problem_id`)).then((r) => r.rows[0].problem_id as string);
  // Вставка: сотрудник не ставит признак черновика AI-сотрудника и итог черновика.
  await expect(insert(care, ', is_agent_draft', `, 'investigating', true`)).rejects.toThrow(/признак черновика/);
  await expect(insert(care, ', draft_outcome', `, 'investigating', 'accepted'`)).rejects.toThrow(/итог черновика/);
  const active = await insert(care, '', `, 'investigating'`);
  // Правка: признак не меняется, итог у проблемы не из черновика не ставится.
  const set = (actor: Actor, id: string, change: string) => run(actor, `update hdp_problems set ${change} where problem_id = $1`, [id]);
  await expect(set(care, active, 'is_agent_draft = true')).rejects.toThrow(/признак черновика/);
  await expect(set(care, active, `draft_outcome = 'accepted'`)).rejects.toThrow(/итог черновика/);
  await expect(set(f.adminStaff.actor, active, `status = 'closed', draft_outcome = 'rejected'`)).rejects.toThrow(/итог черновика/);

  // Черновик AI-сотрудника: принятие ставит accepted, после него итог не меняется и не снимается.
  const draft = (await pools.root.query(`insert into hdp_problems (internal_title, status, is_agent_draft) values ('Черновик', 'draft', true) returning problem_id`)).rows[0].problem_id as string;
  await expect(set(care, draft, `status = 'investigating', draft_outcome = 'rejected'`)).rejects.toThrow(/итог черновика/);
  await expect(set(care, draft, 'is_agent_draft = false')).rejects.toThrow(/признак черновика/);
  expect(await set(care, draft, `status = 'investigating', draft_outcome = 'accepted'`)).toBe(1);
  for (const change of [`draft_outcome = null`, `draft_outcome = 'rejected', status = 'closed'`]) await expect(set(care, draft, change), change).rejects.toThrow(/итог черновика/);
  // Обычная работа с принятой проблемой проходит.
  expect(await set(care, draft, `status = 'fixing'`)).toBe(1);
  expect((await pools.root.query(`select is_agent_draft, draft_outcome from hdp_problems where problem_id = $1`, [draft])).rows[0]).toEqual({ is_agent_draft: true, draft_outcome: 'accepted' });
});
