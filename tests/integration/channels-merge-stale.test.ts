import { expect, test } from 'vitest';
import { processInbound } from '@/modules/hdh/api/jobs';
import { createTicket, mergeTicket } from '@/modules/hdt/api';
import { clientCtx, ensureOrg, staffCtx, staffWithRole, verifiedClientFixture } from './helpers/auth';
import { CHANNEL_SYSTEM, channelsPerTest, deliver, event, linkTestIdentity, post, testAccount, ticketsOfThread, uid } from './helpers/channels';
import { pools } from './helpers/db';

// HDH1, часть А (разбор hdh-improve.md, Б1 и Б2; решение 0600): объединение обращений не рвёт переписку канала,
// "устарело" считается от времени приёма события, а не от момента разбора.

channelsPerTest();

const messagesOf = (ticketId: string) =>
  pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and author_type = 'client' order by created_on`, [ticketId]).then((r) => r.rows.map((x) => x.body as string));
const ticketCount = (orgId: string) => pools.root.query(`select count(*)::int as n from hdt_tickets where org_id = $1`, [orgId]).then((r) => r.rows[0].n as number);

async function linkedClient(): Promise<{ userId: string; orgId: string; chat: string }> {
  const orgId = await ensureOrg(uid('Клиент объединения'));
  const user = await verifiedClientFixture(`${uid('merge')}@example.uz`, { orgId });
  const chat = uid('chat');
  await linkTestIdentity(user.userId, chat);
  return { userId: user.userId, orgId, chat };
}

/** Обращение A из канала и обращение B из портала того же клиента; A объединено в B. */
async function mergedPair() {
  const account = await testAccount();
  const c = await linkedClient();
  expect((await deliver(account, { chat: c.chat, text: 'Касса не печатает чек', messageId: 'm-first' })).result).toBe('message');
  const [a] = await ticketsOfThread(account.accountId, c.chat);
  const b = await createTicket(await clientCtx({ userId: c.userId }), { description: 'Чек не печатается на второй точке', type: 'bug', impact: 'minor', locale: 'ru' });
  const bId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [b.number])).rows[0].ticket_id as string;
  await mergeTicket(staffCtx(await staffWithRole('agent_l1')), { number: a.number, intoNumber: b.number });
  return { account, c, a, bId, before: await ticketCount(c.orgId) };
}

test('объединение: следующее сообщение клиента в канале идёт в главное обращение, третьего обращения нет (Б1)', async () => {
  const { account, c, bId, before } = await mergedPair();
  expect((await deliver(account, { chat: c.chat, text: 'Всё ещё не печатает' })).result).toBe('message');
  expect(await ticketCount(c.orgId)).toBe(before);
  expect(await messagesOf(bId)).toContain('Всё ещё не печатает');
  // Диалог теперь связан и с главным обращением: ответы сотрудника по нему уходят в канал.
  expect((await ticketsOfThread(account.accountId, c.chat)).map((t) => t.ticket_id)).toContain(bId);
});

test('объединение: ответ на сообщение объединённого обращения попадает в главное (Б1)', async () => {
  const { account, c, bId, before } = await mergedPair();
  expect((await deliver(account, { chat: c.chat, text: 'Вот скриншот', replyTo: 'm-first' })).result).toBe('message');
  expect(await ticketCount(c.orgId)).toBe(before);
  expect(await messagesOf(bId)).toContain('Вот скриншот');
});

test('событие разобрано через 26 часов после приёма: сообщение не теряется (Б2, 19.20)', async () => {
  const account = await testAccount();
  const c = await linkedClient();
  const at = new Date(Date.now() - 26 * 3_600_000);
  const raw = event({ chat: c.chat, text: 'Фоновый процесс стоял', at });
  expect((await post(account.key, raw)).status).toBe(200);
  // Событие принято вовремя, а разбор задержался: фоновый процесс стоял больше суток.
  const inboundId = (await pools.root.query(`update hdh_inbound set received_on = $2 where account_id = $1 returning inbound_id`, [account.accountId, at])).rows[0].inbound_id as string;
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('message');
  const [ticket] = await ticketsOfThread(account.accountId, c.chat);
  expect((await pools.root.query(`select description from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0].description).toBe('Фоновый процесс стоял');
});

test('событие, которое канал прислал через сутки после отправки, по-прежнему устарело (C-T2)', async () => {
  const account = await testAccount();
  const c = await linkedClient();
  expect((await deliver(account, { chat: c.chat, text: 'старое', at: new Date(Date.now() - 25 * 3_600_000) })).result).toBe('stale');
  expect(await ticketsOfThread(account.accountId, c.chat)).toEqual([]);
});
