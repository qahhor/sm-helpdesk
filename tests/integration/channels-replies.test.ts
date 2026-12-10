import { expect, test } from 'vitest';
import { replyChannelChoice } from '@/modules/hdh/api/replies';
import { scriptTestChannel, testChannelSent } from '@/modules/hdh/testing';
import { dispatchOutbox, threadDeliveryStates } from '@/modules/hdn/api/outbox';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { liveChangedSince } from '@/modules/hdt/api/live';
import { clientCtx, ensureOrg, staffCtx, staffWithRole, verifiedClientFixture } from './helpers/auth';
import { channelsPerTest, deliver, linkTestIdentity, outboxOf, testAccount, ticketsOfThread, uid } from './helpers/channels';
import { pools } from './helpers/db';

// Веха C0, поток В: ответ сотрудника в канал и состояние доставки (ТЗ 19.6 "куда уходит ответ", CH-11, CH-17;
// план C0, решения 12-15; ответ владельца 0261 о запасном письме). Канал: заглушка test.

const box = channelsPerTest();
const OUTBOX = { type: 'system', job: 'outbox.dispatch' } as const;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

async function conversation() {
  const account = await testAccount();
  const orgId = await ensureOrg('Клиент канала');
  const client = await verifiedClientFixture(`${uid('rep')}@example.uz`, { orgId });
  const chat = uid('chat');
  await linkTestIdentity(client.userId, chat);
  await deliver(account, { chat, text: 'Не печатается чек' });
  const [ticket] = await ticketsOfThread(account.accountId, chat);
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = $2`, [account.accountId, chat])).rows[0].thread_id as string;
  const staff = staffCtx(await staffWithRole('agent_l1'));
  // Подтверждение "создано" уходит заранее: тесты считают только свои строки.
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  return { account, client, chat, ticket, threadId, staff };
}

async function reply(c: Awaited<ReturnType<typeof conversation>>, body: string, channelThreadId: string | null = c.threadId) {
  const view = await getAgentTicket(c.staff, c.ticket.number);
  if (!view) throw new Error('обращение не найдено');
  return postStaffMessage(c.staff, { number: c.ticket.number, body, internal: false, seenVersion: view.version, channelThreadId });
}

const replies = async (c: Awaited<ReturnType<typeof conversation>>) => (await outboxOf(c.account.accountId, c.chat)).filter((o) => o.template === 'channel_reply');

test('ответ в канал: строка очереди диалога, отправка заглушкой, отметки доставлено и прочитано, назад состояние не идёт (CH-11, CH-17)', async () => {
  const c = await conversation();
  expect(await reply(c, 'Перезапустите службу печати')).toEqual({ ok: true });
  const [row] = await replies(c);
  expect(row).toMatchObject({ status: 'queued', ticket_id: c.ticket.ticket_id });
  expect(row?.payload).toEqual({ template: 'channel_reply' });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = testChannelSent().at(-1);
  expect(sent?.out.text).toBe('Перезапустите службу печати');
  expect(sent?.out.link?.url).toMatch(new RegExp(`/tickets/SUP-${c.ticket.number}$`));
  const externalId = sent?.externalMessageId as string;
  expect((await pools.root.query(`select direction, outbox_id from hdh_message_refs where external_message_id = $1`, [externalId])).rows).toEqual([{ direction: 'out', outbox_id: row?.outbox_id }]);
  const state = async () => (await threadDeliveryStates(c.staff.actor, [row?.message_id as string])).get(row?.message_id as string)?.status;
  expect(await state()).toBe('sent');
  await deliver(c.account, { chat: c.chat, delivery: { messageId: externalId, status: 'delivered' } });
  expect(await state()).toBe('delivered');
  await deliver(c.account, { chat: c.chat, delivery: { messageId: externalId, status: 'read' } });
  await deliver(c.account, { chat: c.chat, delivery: { messageId: externalId, status: 'delivered' } });
  await deliver(c.account, { chat: c.chat, delivery: { messageId: externalId, status: 'failed', reason: 'поздно' } });
  expect(await state()).toBe('read');
});

test('ответ клиента на сообщение сотрудника в канале попадает в то же обращение', async () => {
  const c = await conversation();
  await reply(c, 'Какая версия драйвера?');
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  await pools.root.query(`update hdt_tickets set status = 'waiting_customer' where ticket_id = $1`, [c.ticket.ticket_id]);
  const externalId = testChannelSent().at(-1)?.externalMessageId as string;
  await deliver(c.account, { chat: c.chat, text: 'Версия 4.2', replyTo: externalId });
  const bodies = (await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and author_type = 'client'`, [c.ticket.ticket_id])).rows.map((r) => r.body);
  expect(bodies).toEqual(['Версия 4.2']);
});

test('письмо об ответе запасное к сообщению в канал: Telegram не ставится, письмо пропускается, если канал доставил (решение 0261)', async () => {
  const c = await conversation();
  await reply(c, 'Ответ в канал');
  const [row] = await replies(c);
  const mails = (await pools.root.query(`select channel, fallback_for, status from hdn_outbox where message_id = $1 and channel <> 'test'`, [row?.message_id])).rows;
  expect(mails).toEqual([{ channel: 'email', fallback_for: row?.outbox_id, status: 'queued' }]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  await dispatchOutbox(OUTBOX, later(6), box.provider);
  expect((await pools.root.query(`select status from hdn_outbox where fallback_for = $1`, [row?.outbox_id])).rows).toEqual([{ status: 'skipped' }]);
});

test('сообщения одного диалога уходят по порядку: "слишком часто" держит следующее и не тратит попытку (19.7)', async () => {
  const c = await conversation();
  await reply(c, 'Первый ответ');
  await reply(c, 'Второй ответ');
  scriptTestChannel({ kind: 'retry', retryAfterMs: 30_000 });
  const before = testChannelSent().length;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(testChannelSent().length).toBe(before);
  const [first, second] = await replies(c);
  expect((await pools.root.query(`select status, attempts, last_error from hdn_outbox where outbox_id = $1`, [first?.outbox_id])).rows[0]).toEqual({ status: 'queued', attempts: 0, last_error: 'retry_after' });
  expect(second?.status).toBe('queued');
  await dispatchOutbox(OUTBOX, later(1), box.provider);
  expect(testChannelSent().slice(before).map((s) => s.out.text)).toEqual(['Первый ответ', 'Второй ответ']);
});

test('канал отказал навсегда: диалог заблокирован, причина видна, новый ответ в него не принимается, сообщение клиента снимает блок', async () => {
  const c = await conversation();
  await reply(c, 'Ответ');
  scriptTestChannel({ kind: 'blocked', reason: 'bot_blocked' });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const [row] = await replies(c);
  expect((await pools.root.query(`select status, last_error from hdn_outbox where outbox_id = $1`, [row?.outbox_id])).rows[0]).toEqual({ status: 'failed', last_error: 'bot_blocked' });
  const choice = await replyChannelChoice(c.staff.actor, { ticketId: c.ticket.ticket_id, authorId: c.client.userId, lastClientFromChannel: true });
  expect(choice.options).toEqual([expect.objectContaining({ threadId: c.threadId, available: false, reason: 'thread_blocked' })]);
  expect(choice.defaultThreadId).toBeNull();
  await expect(reply(c, 'Ещё ответ')).rejects.toMatchObject({ code: 'channel_unavailable' });
  // Ответ без канала сохраняется как обычно: портал работает.
  expect(await reply(c, 'Только в портал', null)).toEqual({ ok: true });
  await deliver(c.account, { chat: c.chat, text: 'Я снова здесь' });
  const after = await replyChannelChoice(c.staff.actor, { ticketId: c.ticket.ticket_id, authorId: c.client.userId, lastClientFromChannel: true });
  expect(after).toMatchObject({ defaultThreadId: c.threadId, options: [expect.objectContaining({ available: true, reason: null })] });
  // Личный диалог: смена состояния группы в журнал не пишется (у личного диалога своя запись, план UX7, решение 2).
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'channel.group_changed' and object_id = $1`, [c.threadId])).rows[0].n).toBe(0);
});

test('сбой канала: строка ждёт повтора в очереди, ответ в портале уже сохранён (19.20 "недоступность канала")', async () => {
  const c = await conversation();
  await reply(c, 'Ответ при сбое');
  scriptTestChannel({ kind: 'error', reason: 'timeout' });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const [row] = await replies(c);
  expect((await pools.root.query(`select status, attempts from hdn_outbox where outbox_id = $1`, [row?.outbox_id])).rows[0]).toEqual({ status: 'queued', attempts: 1 });
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_messages where message_id = $1`, [row?.message_id])).rows[0].n).toBe(1);
});

test('выключенный канал и чужой диалог для ответа не выбираются (CH-11, CH-20)', async () => {
  const c = await conversation();
  const other = await conversation();
  await expect(reply(c, 'В чужой диалог', other.threadId)).rejects.toMatchObject({ code: 'channel_unavailable' });
  await pools.root.query(`update hdh_accounts set status = 'disabled' where account_id = $1`, [c.account.accountId]);
  const choice = await replyChannelChoice(c.staff.actor, { ticketId: c.ticket.ticket_id, authorId: c.client.userId, lastClientFromChannel: true });
  expect(choice.options).toEqual([expect.objectContaining({ available: false, reason: 'account_disabled' })]);
  await expect(reply(c, 'В выключенный')).rejects.toMatchObject({ code: 'channel_unavailable' });
});

test('по умолчанию канал последнего сообщения клиента; если клиент последним писал в портале, только портал', async () => {
  const c = await conversation();
  const fromChannel = await replyChannelChoice(c.staff.actor, { ticketId: c.ticket.ticket_id, authorId: c.client.userId, lastClientFromChannel: true });
  expect(fromChannel.defaultThreadId).toBe(c.threadId);
  const fromPortal = await replyChannelChoice(c.staff.actor, { ticketId: c.ticket.ticket_id, authorId: c.client.userId, lastClientFromChannel: false });
  expect(fromPortal.defaultThreadId).toBeNull();
});

// --- Проверка браузерного прогона 08.12.2026 (полный прогон после C7 и U1) ---

test('запасной опрос страницы обращения видит отметку доставки ответа в канал у сотрудника; клиенту это не изменение (CH-17, решение 0280)', async () => {
  // Поток событий отказан пределом три потока на сотрудника: страница спрашивает "изменилось ли после показа". Отметка
  // "доставлено" меняет только строку очереди, без сообщения и события: проверка её не видела, отметка не появлялась.
  const c = await conversation();
  await reply(c, 'Перезапустите службу печати');
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const externalId = testChannelSent().at(-1)?.externalMessageId as string;
  const since = new Date(Date.now() + 1000);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  expect(await liveChangedSince(c.staff.actor, c.ticket.ticket_id, since)).toBe(false);
  await deliver(c.account, { chat: c.chat, delivery: { messageId: externalId, status: 'delivered' } });
  expect(await liveChangedSince(c.staff.actor, c.ticket.ticket_id, since)).toBe(true);
  // Отметки доставки клиенту не показываются (поток тоже шлёт их только сотрудникам).
  expect(await liveChangedSince((await clientCtx(c.client)).actor, c.ticket.ticket_id, since)).toBe(false);
});

test('ответ в канал не ждёт волну писем: строки диалогов берутся из очереди первыми', async () => {
  // Прогон 08.12.2026: в 09:00 по Ташкенту у сотни обращений разом наступило нарушение срока, в очередь встали 3900
  // писем staff_breach, и сообщения бота и ответы в Telegram ждали их по сроку попытки дольше 30 секунд.
  const c = await conversation();
  await pools.root.query(
    `insert into hdn_outbox (channel, recipient_kind, recipient_user_id, template, payload, locale, next_attempt_on)
     select 'email', 'user', $1, 'staff_breach', jsonb_build_object('template', 'staff_breach', 'url', '/agent/tickets/SUP-1', 'kind', 'first_response', 'title', 'Волна', 'number', 1), 'ru', now() - interval '1 minute'
       from generate_series(1, 60)`,
    [c.staff.user.id],
  );
  try {
    await reply(c, 'Ответ во время волны писем');
    const before = testChannelSent().length;
    // Запуск успевает одну строку: ею должен быть ответ в канал, а не письмо, вставшее в очередь раньше.
    let checks = 0;
    await dispatchOutbox(OUTBOX, new Date(), box.provider, null, { concurrency: 1, stopped: () => ++checks > 2 });
    expect(testChannelSent().slice(before).map((s) => s.out.text)).toEqual(['Ответ во время волны писем']);
  } finally {
    await pools.root.query(`delete from hdn_outbox where template = 'staff_breach' and recipient_user_id = $1`, [c.staff.user.id]);
  }
});

test('строка, записанная после начала запуска отправки, уходит в этом же запуске, а не следующим', async () => {
  // Запуск отправки идёт до 50 секунд, пока в очереди есть строки. Строка, записанная после его начала, раньше ждала
  // конца запуска: срок попытки сравнивался со временем начала.
  const c = await conversation();
  const started = new Date(Date.now() - 30_000);
  await reply(c, 'Ответ во время запуска');
  const before = testChannelSent().length;
  await dispatchOutbox(OUTBOX, started, box.provider);
  expect(testChannelSent().slice(before).map((s) => s.out.text)).toEqual(['Ответ во время запуска']);
  // Отметка отправки не раньше записи строки (время приложения с точностью до миллисекунды).
  const [row] = await replies(c);
  const times = (await pools.root.query(`select sent_on >= date_trunc('milliseconds', created_on) as ok from hdn_outbox where outbox_id = $1`, [row?.outbox_id])).rows[0];
  expect(times).toEqual({ ok: true });
});
