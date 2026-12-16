import { beforeEach, expect, test } from 'vitest';
import { processEvents } from '@/modules/hdc/api';
import { setReplyConfigForTests } from '@/modules/hdn/inbound/reply-address';
import { confirmResolution, mergeTicket, rateTicket, returnToL1, takeTicket, ticketsMinute, transferSales, transferToL2 } from '@/modules/hdt/api';
import { setStaffAway } from '@/modules/hdu/api/staff-away';
import { TIME_ZONE } from '@/i18n/locales';
import { ensureServiceOrg, SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { assignTicket, listQueue, setPriority, setStatus, setTicketType } from '@/modules/hdt/api/agent';
import { clientReplyTx } from '@/modules/hdt/core/client-reply';
import { availabilityTick } from '@/modules/hdt/api/availability';
import { reopenAfterAiThanks } from '@/modules/hdt/api/ai-messages';
import { ticketAiState } from '@/modules/hdt/api/triage';
import { chatsBoardStamp } from '@/modules/hdt/api/chats-board';
import { bulkAction, listThanks, saveDraft } from '@/modules/hdt/api';
import { captureQueries } from './helpers/bulk';
import { withActor } from '@/db/with-actor';
import { handleRuleEvent, newRuleRun } from '@/modules/hdw/api/engine';
import { saveRule, setRuleEnabled } from '@/modules/hdw/api/rules';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { inboundPerTest, REPLY } from './helpers/inbound';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План HDT2, часть А (разбор hdt2-improve.md, раздел 1): правила обращений после первого круга.

const MINUTE = { type: 'system', job: 'tickets.minute' } as const;
const INTAKE = { type: 'system', job: 'channel.inbound' } as const;
const RULES = { type: 'system', job: 'automation.process' } as const;
inboundPerTest();
let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  setReplyConfigForTests(REPLY);
  await pools.root.query(`update auth."user" set email = 'a-user@example.uz', "emailVerified" = true where id = $1`, [f.aUser.userId]);
});

const row = (ticketId: string) =>
  pools.root.query(`select status, resolution_type, closed_on from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);
const statusMails = (ticketId: string, userId: string) =>
  pools.root
    .query(`select payload from hdn_outbox where ticket_id = $1 and recipient_user_id = $2 and template = 'ticket_status' and channel = 'email' order by created_on`, [ticketId, userId])
    .then((r) => r.rows.map((x) => x.payload as Record<string, unknown>));

/** Включённое правило события через слой api. */
async function rule(event: string, actions: unknown[]): Promise<string> {
  const admin = staffCtx(f.adminStaff);
  const { ruleId } = await saveRule(admin, { name: 'Правило HDT2', event, conditions: { match: 'all', items: [] }, actions, isStop: false });
  await setRuleEnabled(admin, { ruleId, enabled: true });
  return ruleId;
}
/** Событие обращения и разбор очереди правилами, как в фоновом процессе. */
async function fire(ticketId: string, orgId: string, kind: string) {
  await pools.root.query(`insert into hdc_domain_events (org_id, ticket_id, kind, is_by_rule) values ($1, $2, $3, false)`, [orgId, ticketId, kind]);
  const run = newRuleRun({});
  await processEvents(RULES, (tx, event) => handleRuleEvent(tx, event, run));
}

test('Б13: правило закрывает "Ждём вашего ответа" с итогом "Клиент не ответил": письмо без ссылок оценки, оценка не ставится', async () => {
  const t = f.tickets.aMine;
  await pools.root.query(`update hdt_tickets set status = 'waiting_customer' where ticket_id = $1`, [t.ticketId]);
  await rule('client_replied', [{ action: 'set_status', status: 'closed' }]);
  await fire(t.ticketId, f.orgA.orgId, 'client_replied');
  expect(await row(t.ticketId)).toMatchObject({ status: 'closed', resolution_type: 'no_response' });
  const mails = await statusMails(t.ticketId, f.aUser.userId);
  expect(mails.at(-1)).toMatchObject({ status: 'closed' });
  expect(mails.at(-1)).not.toHaveProperty('rateUrl');
  await expect(rateTicket(await clientCtx(f.aUser), { number: t.number, score: 5 })).rejects.toMatchObject({ code: 'transition_refused' });
});

test('Б18: решение подтвердил администратор клиента: автор получает письмо о закрытии со ссылкой оценки', async () => {
  const t = f.tickets.aMine;
  await pools.root.query(`update hdt_tickets set status = 'resolved', resolved_on = now(), resolution_type = 'solved' where ticket_id = $1`, [t.ticketId]);
  await confirmResolution(await clientCtx(f.aAdmin), t.number);
  expect(await row(t.ticketId)).toMatchObject({ status: 'closed', resolution_type: 'solved' });
  const mails = await statusMails(t.ticketId, f.aUser.userId);
  expect(mails.at(-1)).toMatchObject({ status: 'closed' });
  expect(mails.at(-1)?.rateUrl).toEqual(expect.stringMatching(/^\/rate\?t=/));
});

test('Б14: обращение в "Неопознанных" до привязки не получает нарушения срока по приоритету; обычное получает', async () => {
  await ensureServiceOrg();
  const guest = f.tickets.aPrivate;
  const usual = f.tickets.aMine;
  await pools.root.query(`update hdt_tickets set org_id = $2, visibility = 'private' where ticket_id = $1`, [guest.ticketId, SERVICE_ORG_ID]);
  await pools.root.query(
    `update hdt_tickets set status = 'new', first_responded_on = null, first_response_due_on = now() - interval '1 hour', resolution_due_on = now() - interval '1 hour', ai_state = 'none' where ticket_id = any($1)`,
    [[guest.ticketId, usual.ticketId]],
  );
  await ticketsMinute(MINUTE, new Date());
  const marks = (id: string) => pools.root.query(`select first_response_breached_on, resolution_breached_on from hdt_tickets where ticket_id = $1`, [id]).then((r) => r.rows[0]);
  expect(await marks(guest.ticketId)).toEqual({ first_response_breached_on: null, resolution_breached_on: null });
  expect((await marks(usual.ticketId)).first_response_breached_on).not.toBeNull();
  const { items } = await listQueue(staffCtx(f.care), { queue: 'breached' });
  expect(items.map((i) => i.number)).not.toContain(guest.number);
});

const dayFromToday = (n: number): string => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date(Date.now() + n * 86_400_000));
const NOTE = { reason: 'suspected_bug', checked: 'Период один месяц', needed: 'Проверить права пользователя' };
const assigneeOf = (ticketId: string) => pools.root.query(`select queue, assignee_id from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);

test('Б16: возврат на первую линию не назначает передавшему, если он отметил "Не назначать мне до" или сменил роль', async () => {
  const l1 = staffCtx(f.l1);
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  for (const [ticket, change] of [
    [f.tickets.aOrg, () => setStaffAway(l1, { until: dayFromToday(1) })],
    [f.tickets.bOrg, () => pools.root.query(`update hdu_staff set role = 'sales' where user_id = $1`, [f.l1.userId])],
  ] as const) {
    await takeTicket(l1, ticket.number);
    await transferToL2(l1, { number: ticket.number, ...NOTE });
    await change();
    await returnToL1(l2, { number: ticket.number, explanation: 'Права в порядке, уточните у клиента' });
    expect(await assigneeOf(ticket.ticketId)).toEqual({ queue: 'l1', assignee_id: null });
  }
});

test('Б17: правило "Назначить" не делает первую линию исполнителем обращения второй линии', async () => {
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set queue = 'l2', assignee_id = null where ticket_id = $1`, [t.ticketId]);
  await rule('client_replied', [{ action: 'assign', userId: f.l1.userId }]);
  await fire(t.ticketId, f.orgA.orgId, 'client_replied');
  expect(await assigneeOf(t.ticketId)).toEqual({ queue: 'l2', assignee_id: null });
});

test('Б23: первая линия не сливает обращение линии продаж: понятный отказ forbidden, а не ошибка базы', async () => {
  const dup = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set queue = 'sales' where ticket_id = $1`, [dup.ticketId]);
  await expect(mergeTicket(staffCtx(f.l1), { number: dup.number, intoNumber: f.tickets.aMine.number })).rejects.toMatchObject({ code: 'forbidden' });
});

test('Б24: правило не переводит в продажи обращение "В разработке": тот же запрет, что у сотрудника', async () => {
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set queue = 'l2', status = 'in_development' where ticket_id = $1`, [t.ticketId]);
  await rule('client_replied', [{ action: 'set_queue', queue: 'sales' }]);
  await fire(t.ticketId, f.orgA.orgId, 'client_replied');
  expect(await assigneeOf(t.ticketId)).toMatchObject({ queue: 'l2' });
});

test('Б26: дубль не меняют (merged); подъём закрытого обращения до P1 дежурных не будит', async () => {
  const l1 = staffCtx(f.l1);
  const dup = f.tickets.aOrg;
  await mergeTicket(l1, { number: dup.number, intoNumber: f.tickets.aMine.number });
  await expect(setPriority(l1, { number: dup.number, priority: 'p1', reason: 'Срочно' })).rejects.toMatchObject({ code: 'merged' });
  await expect(setTicketType(l1, { number: dup.number, type: 'question' })).rejects.toMatchObject({ code: 'merged' });

  const t = f.tickets.bOrg;
  await pools.root.query(`update hdt_tickets set status = 'closed', closed_on = now(), first_responded_on = null, priority = 'p3' where ticket_id = $1`, [t.ticketId]);
  await setPriority(l1, { number: t.number, priority: 'p1', reason: 'Проверка' });
  const run = newRuleRun({});
  await processEvents(RULES, (tx, event) => handleRuleEvent(tx, event, run));
  expect((await pools.root.query(`select count(*)::int as n from hdn_outbox where ticket_id = $1 and template = 'oncall_p1'`, [t.ticketId])).rows[0].n).toBe(0);
});

test('Б28: ответ клиента из канала не открывает закрытое дольше срока и дубль, даже если вызывающий не проверил', async () => {
  const t = f.tickets.aMine;
  await pools.root.query(`update hdt_tickets set status = 'closed', closed_on = now() - interval '40 days', resolved_on = now() - interval '40 days' where ticket_id = $1`, [t.ticketId]);
  const reply = (ticketId: string) =>
    withActor(INTAKE, (tx) => clientReplyTx(tx, { orgId: f.orgA.orgId, ticketId, authorId: f.aUser.userId, body: 'Опять ошибка', source: 'telegram', hasFiles: false }));
  await expect(reply(t.ticketId)).rejects.toMatchObject({ code: 'reopen_expired' });
  expect(await row(t.ticketId)).toMatchObject({ status: 'closed' });
  await mergeTicket(staffCtx(f.l1), { number: f.tickets.aOrg.number, intoNumber: f.tickets.aPrivate.number });
  await expect(reply(f.tickets.aOrg.ticketId)).rejects.toMatchObject({ code: 'merged' });
});

const pickups = (ticketId: string) =>
  pools.root.query(`select to_line, picked_up_on is not null as picked, picked_up_by from hdt_ticket_line_transfers where ticket_id = $1 and to_line <> 'l1' order by created_on`, [ticketId]).then((r) => r.rows);

test('Б15: передачу на вторую линию "взяли", когда руководитель назначил исполнителя или вторая линия сменила статус', async () => {
  const l1 = staffCtx(f.l1);
  const lead = staffCtx(await staffWithRole('agent_l2'));
  const other = await staffWithRole('agent_l2');
  const a = f.tickets.aOrg;
  await takeTicket(l1, a.number);
  await transferToL2(l1, { number: a.number, ...NOTE });
  await assignTicket(lead, { number: a.number, assigneeId: other.userId });
  expect(await pickups(a.ticketId)).toEqual([{ to_line: 'l2', picked: true, picked_up_by: lead.actor.userId }]);

  const b = f.tickets.bOrg;
  await takeTicket(l1, b.number);
  await transferToL2(l1, { number: b.number, ...NOTE });
  await setStatus(lead, { number: b.number, to: 'in_development' });
  expect(await pickups(b.ticketId)).toEqual([{ to_line: 'l2', picked: true, picked_up_by: lead.actor.userId }]);
});

test('Б27: напоминание "ждём ответа" уходит, как только прошло N рабочих дней, даже если календарных суток меньше', async () => {
  const t = f.tickets.aMine;
  // Среда 19:30 по Ташкенту плюс 3 рабочих дня: суббота, конец рабочего дня 17:00 (суббота до 17:00). Суток прошло меньше трёх.
  await pools.root.query(
    `update hdt_tickets set status = 'waiting_customer', waiting_customer_since = '2026-12-09T14:30:00Z', last_client_message_on = null, waiting_reminded_on = null where ticket_id = $1`,
    [t.ticketId],
  );
  await ticketsMinute(MINUTE, new Date('2026-12-12T12:30:00Z'));
  expect((await pools.root.query(`select waiting_reminded_on from hdt_tickets where ticket_id = $1`, [t.ticketId])).rows[0].waiting_reminded_on).not.toBeNull();
});

test('К14: живой чат остался за сотрудником "Не на линии" (освобождение сорвалось раньше): шаг chat.tick его снимает', async () => {
  const t = f.tickets.aOrg;
  await pools.root.query(`insert into hdt_agent_availability (user_id, status) values ($1, 'offline') on conflict (user_id) do update set status = 'offline'`, [f.l1.userId]);
  await pools.root.query(`update hdt_tickets set mode = 'live', status = 'in_progress', assignee_id = $2 where ticket_id = $1`, [t.ticketId, f.l1.userId]);
  await availabilityTick({ type: 'system', job: 'chat.tick' });
  expect(await assigneeOf(t.ticketId)).toMatchObject({ assignee_id: null });
});

test('К25: неверный идентификатор в точке входа даёт invalid_input, а не ошибку Zod', async () => {
  await expect(ticketAiState(staffCtx(f.l1), 'не-идентификатор')).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(reopenAfterAiThanks({ type: 'system', job: 'ai.thanks' }, 'не-идентификатор')).rejects.toMatchObject({ code: 'invalid_input' });
});

test('М20: отметка раздела "Чаты" меняется при назначении живого чата и не меняется без изменений', async () => {
  const lead = staffCtx(f.l1);
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set mode = 'live', status = 'in_progress', assignee_id = null where ticket_id = $1`, [t.ticketId]);
  const first = await chatsBoardStamp(lead);
  expect(await chatsBoardStamp(lead)).toBe(first);
  await pools.root.query(`update hdt_tickets set assignee_id = $2, modified_on = now() + interval '1 second' where ticket_id = $1`, [t.ticketId, f.l1.userId]);
  expect(await chatsBoardStamp(lead)).not.toBe(first);
  const second = await chatsBoardStamp(lead);
  await pools.root.query(`insert into hdt_agent_availability (user_id, status, seen_on) values ($1, 'online', now()) on conflict (user_id) do update set status = 'online', seen_on = now(), status_changed_on = now()`, [f.care.userId]);
  expect(await chatsBoardStamp(lead)).not.toBe(second);
});

test('М24: "Не открыли обращение" листается по ключу: все строки по разу, без смещения', async () => {
  const t = f.tickets.aOrg;
  // 120 благодарностей, по три с одним временем: ключ различает их по идентификатору сообщения.
  await pools.root.query(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_thanks, created_on)
     select $1, $2, $3, 'client', 'Спасибо ' || g, true, date_trunc('minute', now()) - (g / 3) * interval '1 minute' + interval '0.000123 seconds'
       from generate_series(1, 120) g`,
    [f.orgA.orgId, t.ticketId, f.aUser.userId],
  );
  const lead = staffCtx(f.l1);
  const seen: string[] = [];
  let after: string | undefined;
  const { queries } = await captureQueries(async () => {
    for (let page = 0; page < 5; page += 1) {
      const out = await listThanks(lead, after ? { after } : {});
      seen.push(...out.items.map((item) => item.body));
      if (!out.next) break;
      after = out.next;
    }
  });
  expect(seen).toHaveLength(120);
  expect(new Set(seen).size).toBe(120);
  expect(queries.filter((q) => /\boffset\b/i.test(q.text))).toEqual([]);
});

test('М24: сохранение черновика удаляет свои черновики старше 30 дней, чужие и свежие остаются', async () => {
  const lead = staffCtx(f.l1);
  // Без триггеров: отметку времени изменения триггер ставит сам.
  const client = await pools.root.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(
      `insert into hdt_reply_drafts (ticket_id, user_id, body, created_on, modified_on) values
         ($1, $3, 'старый свой', now() - interval '31 days', now() - interval '31 days'), ($2, $3, 'свежий свой', now() - interval '29 days', now() - interval '29 days'),
         ($1, $4, 'старый чужой', now() - interval '40 days', now() - interval '40 days')`,
      [f.tickets.aPrivate.ticketId, f.tickets.bOrg.ticketId, f.l1.userId, f.care.userId],
    );
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
  await saveDraft(lead, { number: f.tickets.aOrg.number, body: 'Новый ответ', internal: false });
  const left = (await pools.root.query(`select body from hdt_reply_drafts order by body`)).rows.map((r) => r.body);
  expect(left).toEqual(['Новый ответ', 'свежий свой', 'старый чужой']);
});

test('К18: срок продаж из настройки действует, когда передаёт сотрудник первой линии, а не администратор', async () => {
  // Таблицу настроек под RLS читают только система и администратор: настройка читается системой до транзакции.
  await pools.root.query(`insert into hdc_settings (code, value) values ('sla.sales_first_response_minutes', '45') on conflict (code) do update set value = excluded.value`);
  const l1 = staffCtx(f.l1);
  const t = f.tickets.aOrg;
  await transferSales(l1, { number: t.number, to: 'sales', explanation: 'Клиент спрашивает цену' });
  const { rows } = await pools.root.query<{ created: string; due: string }>(
    `select created_on::text as created, pickup_due_on::text as due from hdt_ticket_line_transfers where ticket_id = $1 order by created_on desc limit 1`,
    [t.ticketId],
  );
  const { rows: minutes } = await pools.root.query<{ n: number }>(
    `select count(*)::int as n from generate_series($1::timestamptz, $2::timestamptz - interval '1 minute', interval '1 minute') m`,
    [rows[0]!.created, rows[0]!.due],
  );
  // Около 45 рабочих минут (вне рабочего времени срок сдвигается дальше), а не 15 по умолчанию; срок округляется до минуты.
  expect(minutes[0]!.n).toBeGreaterThan(30);
  await pools.root.query(`delete from hdc_settings where code = 'sla.sales_first_response_minutes'`);
});

test('К22: массовое назначение читает справочник сотрудников один раз на пачку', async () => {
  const l1 = staffCtx(f.l1);
  const numbers = [f.tickets.aOrg.number, f.tickets.aPrivate.number, f.tickets.aMine.number, f.tickets.bOrg.number];
  const { result, queries } = await captureQueries(() => bulkAction(l1, { action: 'assign', numbers, assigneeId: f.l1.userId }), { identity: true });
  expect(result.done).toHaveLength(4);
  // Справочник назначаемых выбирает сотрудников с ролью из таблицы сотрудников: по запросу на пачку, а не на обращение.
  expect(queries.filter((q) => /from "hdu_staff"/.test(q.text) && /"is_lead"/.test(q.text))).toHaveLength(1);
});
