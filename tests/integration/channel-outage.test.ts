import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { checkTelegramBacklog, processInbound, requeueStaleInbound } from '@/modules/hdh/api/jobs';
import { visitorHandoff, visitorMessage, startVisitorSession } from '@/modules/hdh/api/visitor';
import { createSiteChatAccountTx } from '@/modules/hdh/core/accounts';
import { visitorIpHash } from '@/modules/hdh/core/visitor';
import { TELEGRAM_BACKLOG_MAX } from '@/modules/hdh/api/telegram-backlog';
import { opsAlertText } from '@/modules/hdn/api/ops';
import { handleEmailWebhook } from '@/modules/hdn/api/webhook-email';
import { TelegramError } from '@/modules/hdn/api';
import { replyToTicket } from '@/modules/hdt/api';
import { sendChatMessage } from '@/modules/hdt/api/chat';
import { handleChatMessages } from '@/modules/hdt/api/chat-http';
import { intakeEmail } from '@/modules/hdt/api/email-intake';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { clientCtx } from './helpers/auth';
import { CHANNEL_SYSTEM } from './helpers/channels';
import { enableChat, pools } from './helpers/db';
import { inboundPerTest, INTAKE, receive, SYSTEM as EMAIL_SYSTEM } from './helpers/inbound';
import { memoryBotPerTest } from './helpers/telegram';
import { deliverTelegram, postTelegram, telegramAccountRow, tgMessage } from './helpers/telegram-channel';
import { memoryWhatsAppPerTest, postWhatsApp, waText, whatsappAccountRow } from './helpers/whatsapp-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C7, поток Д (план C7, пункты 1, 3, 4; ответ владельца 08.12.2026, решение 0296 пункт 4; решение 0277): сообщение
// клиента, отправленное во время сбоя портала, доходит до сервера ровно один раз. Чат: повтор с тем же ключом клиента
// даёт одно сообщение. Telegram, WhatsApp и почта: поставщик после восстановления доставляет то же событие ещё раз,
// у оператора одно сообщение. Telegram: очередь недоставленных событий у поставщика даёт сигнал дежурным.

const HUB = process.env.HUB_URL as string;
const SECRET = process.env.EMBED_TOKEN_SECRET as string;
const mail = inboundPerTest();
const tg = memoryBotPerTest();
memoryWhatsAppPerTest();
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  // Чат с поддержкой по умолчанию выключен (решение 0304): организациям набора его включают.
  await enableChat(f.orgA.orgId, f.orgB.orgId);
  setAiClientForTests(new StubAiClient());
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
});
afterEach(() => setAiClientForTests());

const clientMessages = (ticketId: string, body: string) =>
  pools.root.query(`select message_id, client_key from hdt_ticket_messages where ticket_id = $1 and author_type = 'client' and body = $2`, [ticketId, body]).then((r) => r.rows);
/** Обращения из чата автора (у клиентов набора есть и обычные обращения). */
const ticketsBy = (authorId: string) => pools.root.query(`select ticket_id, client_key from hdt_tickets where author_id = $1 and source = 'chat'`, [authorId]).then((r) => r.rows);
const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Чат: портал, виджет, чат на сайте ---

test('чат: первое сообщение и ответ, повторённые с тем же ключом клиента, дают одно обращение и одно сообщение', async () => {
  const ctx = await clientCtx(f.aUser);
  const k1 = randomUUID();
  const first = await sendChatMessage(ctx, { body: 'Не печатается чек', clientKey: k1 });
  expect(first.created).toBe(true);
  // Ответ сервера потерян (портал упал после записи), клиент отправляет снова с тем же ключом.
  const again = await sendChatMessage(ctx, { body: 'Не печатается чек', clientKey: k1 });
  expect(again).toMatchObject({ ticketId: first.ticketId, number: first.number, created: false, duplicate: true });
  expect(await ticketsBy(f.aUser.userId)).toEqual([{ ticket_id: first.ticketId, client_key: k1 }]);
  expect(await clientMessages(first.ticketId, 'Не печатается чек')).toEqual([]);

  const k2 = randomUUID();
  const reply = await sendChatMessage(ctx, { body: 'Уточнение', clientKey: k2 });
  expect(reply).toMatchObject({ ticketId: first.ticketId, created: false, duplicate: false });
  const replyAgain = await sendChatMessage(ctx, { body: 'Уточнение', clientKey: k2 });
  expect(replyAgain).toMatchObject({ ticketId: first.ticketId, created: false, duplicate: true, messageId: reply.messageId });
  expect(await clientMessages(first.ticketId, 'Уточнение')).toEqual([{ message_id: reply.messageId, client_key: k2 }]);

  // Страница чата в портале пишет в своё обращение по номеру; повтор с тем же ключом не дописывает.
  const k3 = randomUUID();
  await sendChatMessage(ctx, { number: first.number, body: 'Со страницы обращения', clientKey: k3 });
  await sendChatMessage(ctx, { number: first.number, body: 'Со страницы обращения', clientKey: k3 });
  expect(await clientMessages(first.ticketId, 'Со страницы обращения')).toHaveLength(1);

  // Две попытки одновременно (повтор ушёл, пока первая ещё шла): одно сообщение.
  const k4 = randomUUID();
  await Promise.all([sendChatMessage(ctx, { body: 'Одновременно', clientKey: k4 }), sendChatMessage(ctx, { body: 'Одновременно', clientKey: k4 })]);
  expect(await clientMessages(first.ticketId, 'Одновременно')).toHaveLength(1);

  // Без ключа (старый клиент) каждое нажатие по-прежнему сообщение.
  await sendChatMessage(ctx, { body: 'Без ключа' });
  await sendChatMessage(ctx, { body: 'Без ключа' });
  expect(await clientMessages(first.ticketId, 'Без ключа')).toHaveLength(2);

  // Ключ клиента: только UUID.
  await expect(sendChatMessage(ctx, { body: 'x', clientKey: 'not-a-uuid' })).rejects.toMatchObject({ code: 'invalid_input' });
  // Тот же ключ у другого клиента: своё обращение, чужое не находится и не раскрывается.
  const other = await sendChatMessage(await clientCtx(f.bUser), { body: 'Чужой чат', clientKey: k2 });
  expect(other).toMatchObject({ created: true, duplicate: false });
  expect(other.ticketId).not.toBe(first.ticketId);
});

test('чат по номеру пишет только в обращение из чата: обычное обращение портала получает "не найдено" (проверка C7, С1)', async () => {
  const ctx = await clientCtx(f.aUser);
  // Обращение портала, видимое клиенту: путь чата не пишет в него мимо предела ответов (ТЗ 14.5).
  const portal = f.tickets.aMine;
  await expect(sendChatMessage(ctx, { number: portal.number, body: 'Мимо предела ответов' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(sendChatMessage(ctx, { number: portal.number, body: 'Мимо предела ответов', clientKey: randomUUID() })).rejects.toMatchObject({ code: 'not_found' });
  expect(await clientMessages(portal.ticketId, 'Мимо предела ответов')).toEqual([]);
  // Своё обращение из чата по номеру принимает.
  const chat = await sendChatMessage(ctx, { body: 'Начало чата' });
  await sendChatMessage(ctx, { number: chat.number, body: 'Со страницы чата' });
  expect(await clientMessages(chat.ticketId, 'Со страницы чата')).toHaveLength(1);
});

test('ответ в обращении: повтор записанного ответа с тем же ключом проходит при исчерпанном пределе ответов (проверка C7, С4)', async () => {
  const ctx = await clientCtx(f.aUser);
  const { number, ticketId } = f.tickets.aMine;
  const key = randomUUID();
  await replyToTicket(ctx, { number, body: 'Ответ до сбоя', clientKey: key });
  // Ответ сервера потерян, а предел ответов за час тем временем исчерпан другими ответами.
  await pools.root.query(`update hdc_rate_limits set hits = 1000 where code like 'ticket-reply:user:%'`);
  await expect(replyToTicket(ctx, { number, body: 'Ответ до сбоя', clientKey: key })).resolves.toBeUndefined();
  expect(await clientMessages(ticketId, 'Ответ до сбоя')).toHaveLength(1);
  // Новая запись по-прежнему расходует предел.
  await expect(replyToTicket(ctx, { number, body: 'Новый ответ', clientKey: randomUUID() })).rejects.toMatchObject({ code: 'rate_limited' });
  expect(await clientMessages(ticketId, 'Новый ответ')).toEqual([]);
});

test('чат: повтор первого сообщения одновременно с первой попыткой не создаёт второе обращение', async () => {
  const ctx = await clientCtx(f.aUser);
  const key = randomUUID();
  const [a, b] = await Promise.all([sendChatMessage(ctx, { body: 'Первое', clientKey: key }), sendChatMessage(ctx, { body: 'Первое', clientKey: key })]);
  expect(a.ticketId).toBe(b.ticketId);
  expect(await ticketsBy(f.aUser.userId)).toHaveLength(1);
  expect(await clientMessages(a.ticketId, 'Первое')).toEqual([]);
});

test('виджет: точка входа чата и ответ в обращении принимают повтор с тем же ключом без дубля', async () => {
  const token = await signEmbedToken({ userId: f.aUser.userId, orgId: f.orgA.orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
  const post = (body: unknown) =>
    handleChatMessages(
      new Request(`${HUB}/api/chat/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: HUB, 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify(body),
      }),
    );
  const key = randomUUID();
  const created = await post({ body: 'Из виджета', clientKey: key });
  expect(created.status).toBe(201);
  const repeated = await post({ body: 'Из виджета', clientKey: key });
  expect(repeated.status).toBe(200);
  const { number } = (await created.json()) as { number: number };
  expect(await repeated.json()).toMatchObject({ number, created: false, duplicate: true });
  expect(await ticketsBy(f.aUser.userId)).toHaveLength(1);
  expect((await post({ body: 'Из виджета', clientKey: 'abc' })).status).toBe(400);

  // Ответ в обращении виджета (POST /api/embed/tickets/{номер}, action reply) тем же общим путём.
  const ctx = await clientCtx(f.aUser);
  const replyKey = randomUUID();
  await replyToTicket(ctx, { number, body: 'Ответ из виджета', clientKey: replyKey });
  await replyToTicket(ctx, { number, body: 'Ответ из виджета', clientKey: replyKey });
  const [ticket] = await ticketsBy(f.aUser.userId);
  expect(await clientMessages(ticket.ticket_id as string, 'Ответ из виджета')).toHaveLength(1);
});

test('чат на сайте: вопрос чат-боту и сообщение сотруднику, повторённые с тем же ключом, записаны один раз', async () => {
  await createSiteChatAccountTx(f.adminStaff.actor, 'Сайт Smartup');
  const key = randomUUID();
  const { token } = await startVisitorSession({ name: 'Алишер', phone: '+998 90 123-45-67', locale: 'ru' }, { ip: null, ipHash: visitorIpHash(key), rateKey: `visitor-session:test:${key}` });
  const ask = (text: string, clientKey: string) => visitorMessage(token, { text, clientKey }, { rateKey: `kb-answer:test:${randomUUID()}`, answerDeps: { findParts: async () => ({ parts: [] }) } });
  const botKey = randomUUID();
  const first = await ask('Как распечатать чек?', botKey);
  const second = await ask('Как распечатать чек?', botKey);
  expect(second.bot).toEqual(first.bot);
  const turns = (await pools.root.query(`select turns from hdh_visitor_sessions where token_hash = encode(sha256($1::bytea), 'hex')`, [token])).rows[0].turns as { kind: string }[];
  expect(turns.map((t) => t.kind)).toEqual(['visitor', 'bot']);

  const { number } = await visitorHandoff(token);
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  const staffKey = randomUUID();
  await ask('Чек всё равно не печатается', staffKey);
  await ask('Чек всё равно не печатается', staffKey);
  expect(await clientMessages(ticketId, 'Чек всё равно не печатается')).toHaveLength(1);
  await expect(visitorMessage(token, { text: 'x', clientKey: 'nope' }, { rateKey: 'kb-answer:test:x' })).rejects.toMatchObject({ code: 'invalid_input' });
});

// --- Каналы поставщиков: повторная доставка того же события после восстановления ---

const threadTickets = (accountId: string, chat: string) =>
  pools.root
    .query(
      `select tk.ticket_id, tk.description from hdh_ticket_links l join hdh_threads t on t.thread_id = l.thread_id join hdt_tickets tk on tk.ticket_id = l.ticket_id
        where t.account_id = $1 and t.external_id = $2`,
      [accountId, chat],
    )
    .then((r) => r.rows);
const bodyCount = (body: string) =>
  pools.root.query(`select (select count(*) from hdt_ticket_messages where body = $1)::int + (select count(*) from hdt_tickets where description = $1)::int as n`, [body]).then((r) => r.rows[0].n as number);

test('Telegram: портал вернулся, поставщик доставляет то же событие повторно - у оператора одно сообщение', async () => {
  const account = await telegramAccountRow();
  const person = { id: 7_700_001, first_name: 'Ali' };
  // Сбой: портал не ответил, Telegram держит событие. После восстановления оно приходит, затем ещё раз (ответ 200
  // потерян) и разбирается дважды (повтор задачи).
  const update = tgMessage(person, 'Не работает касса');
  const first = await deliverTelegram(account, update);
  expect(first.result).toBe('message');
  expect((await postTelegram(account.key, update)).status).toBe(200);
  expect(await processInbound(CHANNEL_SYSTEM, first.inboundId)).toBe('message');
  expect(await threadTickets(account.accountId, String(person.id))).toHaveLength(1);
  expect(await bodyCount('Не работает касса')).toBe(1);

  // Второе сообщение в тот же диалог: событие записано, но фоновый процесс лежал и задачу не взял. Обход через
  // 5 минут ставит её снова; поставщик тем временем доставил событие повторно.
  const reply = tgMessage(person, 'Касса не открывается после обновления');
  expect((await postTelegram(account.key, reply)).status).toBe(200);
  expect((await postTelegram(account.key, reply)).status).toBe(200);
  await pools.root.query(`update hdh_inbound set received_on = now() - interval '10 minutes' where account_id = $1 and processed_on is null`, [account.accountId]);
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  const pending = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, String(reply.update_id)])).rows;
  expect(pending).toHaveLength(1);
  await processInbound(CHANNEL_SYSTEM, pending[0].inbound_id as string);
  await processInbound(CHANNEL_SYSTEM, pending[0].inbound_id as string);
  expect(await bodyCount('Касса не открывается после обновления')).toBe(1);
});

test('WhatsApp: повторная доставка того же сообщения после восстановления даёт одно сообщение у оператора', async () => {
  const account = await whatsappAccountRow();
  const from = { waId: '998901110777', name: 'Дилшод' };
  const sent = waText(from, 'Не приходит накладная');
  for (let i = 0; i < 3; i++) expect((await postWhatsApp(account.key, sent.body)).status).toBe(200);
  const rows = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1`, [account.accountId])).rows;
  expect(rows).toHaveLength(1);
  for (let i = 0; i < 2; i++) await processInbound(CHANNEL_SYSTEM, rows[0].inbound_id as string);
  expect(await threadTickets(account.accountId, from.waId)).toHaveLength(1);
  expect(await bodyCount('Не приходит накладная')).toBe(1);

  const next = waText(from, 'И счёт тоже не приходит');
  for (let i = 0; i < 2; i++) expect((await postWhatsApp(account.key, next.body)).status).toBe(200);
  const nextRow = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, `m:${next.id}`])).rows[0];
  for (let i = 0; i < 2; i++) await processInbound(CHANNEL_SYSTEM, nextRow.inbound_id as string);
  expect(await bodyCount('И счёт тоже не приходит')).toBe(1);
});

test('почта: тот же вебхук письма и то же письмо, отправленное сервером заново, дают одно обращение', async () => {
  const letter = { from: 'Anvar <a-user@example.uz>', subject: 'Не открывается отчёт после сбоя', messageId: `<${randomUUID()}@mail.example.uz>`, text: 'Отчёт не открывается' };
  const { inboundId, emailId } = await receive(mail, letter);
  // Почтовый сервис не получил ответа (портал лежал) и присылает тот же вебхук ещё раз.
  const signed = mail.provider.signedRequest({
    type: 'email.received',
    created_at: new Date().toISOString(),
    data: { email_id: emailId, from: letter.from, to: [INTAKE], cc: [], subject: letter.subject, message_id: letter.messageId },
  });
  expect((await handleEmailWebhook(new Request('http://localhost:3000/api/webhooks/email', { method: 'POST', body: signed.body, headers: signed.headers }))).status).toBe(200);
  expect((await pools.root.query(`select count(*)::int as n from hdn_email_inbound where provider_id = $1`, [emailId])).rows[0].n).toBe(1);
  await intakeEmail(EMAIL_SYSTEM, inboundId);
  await intakeEmail(EMAIL_SYSTEM, inboundId);
  // Сервер отправителя не дождался приёма и отправил письмо заново: новый идентификатор у сервиса, тот же Message-ID.
  const resent = await receive(mail, letter);
  await intakeEmail(EMAIL_SYSTEM, resent.inboundId);
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets where title = $1`, [letter.subject])).rows[0].n).toBe(1);
});

// --- Telegram: очередь недоставленных событий у поставщика ---

test('Telegram: очередь у поставщика выше порога или свежая ошибка доставки - сигнал дежурным один раз за окно', async () => {
  await pools.root.query(`insert into hdc_settings (code, value) values ('notify.oncall_emails', '["duty@smartup24.com"]') on conflict (code) do update set value = excluded.value`);
  const alerts = () => mail.provider.sent.filter((m) => m.idempotencyKey.startsWith('ops-telegram_backlog-'));
  const now = new Date();
  const hook = 'https://hub.example.uz/api/webhooks/channels/key';

  // Бота нет: проверки нет, запроса к Telegram нет.
  tg.bot.webhookInfo = { url: hook, pendingUpdateCount: TELEGRAM_BACKLOG_MAX + 50, lastErrorDate: null };
  expect(await checkTelegramBacklog(CHANNEL_SYSTEM, now)).toBe('skipped');
  const account = await telegramAccountRow();
  // Бот без вебхука (опрос hub telegram:poll вне production): очередь там своя, проверка не нужна.
  tg.bot.webhookInfo = { url: '', pendingUpdateCount: TELEGRAM_BACKLOG_MAX + 50, lastErrorDate: null };
  expect(await checkTelegramBacklog(CHANNEL_SYSTEM, now)).toBe('skipped');
  // Очередь в пределах порога, ошибка доставки давняя: всё в порядке.
  tg.bot.webhookInfo = { url: hook, pendingUpdateCount: TELEGRAM_BACKLOG_MAX, lastErrorDate: new Date(now.getTime() - 6 * 60_000) };
  expect(await checkTelegramBacklog(CHANNEL_SYSTEM, now)).toBe('ok');
  expect(alerts()).toEqual([]);

  tg.bot.webhookInfo = { url: hook, pendingUpdateCount: TELEGRAM_BACKLOG_MAX + 1, lastErrorDate: null };
  expect(await checkTelegramBacklog(CHANNEL_SYSTEM, now)).toBe('alerted');
  expect(await checkTelegramBacklog(CHANNEL_SYSTEM, new Date(now.getTime() + 60_000))).toBe('quiet');
  expect(alerts()).toHaveLength(1);
  expect(alerts()[0]!.message.text).toContain(opsAlertText({ code: 'telegram_backlog', count: TELEGRAM_BACKLOG_MAX + 1 }));

  // Окно прошло: свежая ошибка доставки (портал не отвечает Telegram) даёт новый сигнал при пустой очереди.
  const later = new Date(now.getTime() + 61 * 60_000);
  tg.bot.webhookInfo = { url: hook, pendingUpdateCount: 0, lastErrorDate: new Date(later.getTime() - 60_000) };
  expect(await checkTelegramBacklog(CHANNEL_SYSTEM, later)).toBe('alerted');
  expect(alerts()).toHaveLength(2);

  // Telegram не ответил: обход не падает, сигнала о очереди нет.
  tg.bot.webhookInfoError = new TelegramError('getWebhookInfo', null);
  expect(await checkTelegramBacklog(CHANNEL_SYSTEM, new Date(later.getTime() + 61 * 60_000))).toBe('unavailable');
  tg.bot.webhookInfoError = null;

  // Выключенный бот не проверяется.
  await pools.root.query(`update hdh_accounts set status = 'disabled' where account_id = $1`, [account.accountId]);
  expect(await checkTelegramBacklog(CHANNEL_SYSTEM, new Date(later.getTime() + 3 * 3_600_000))).toBe('skipped');
});

test('Telegram: ежеминутный обход каналов проверяет очередь у поставщика', async () => {
  await pools.root.query(`insert into hdc_settings (code, value) values ('notify.oncall_emails', '["duty@smartup24.com"]') on conflict (code) do update set value = excluded.value`);
  await telegramAccountRow();
  tg.bot.webhookInfo = { url: 'https://hub.example.uz/api/webhooks/channels/key', pendingUpdateCount: TELEGRAM_BACKLOG_MAX + 10, lastErrorDate: null };
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  await settle();
  expect(mail.provider.sent.filter((m) => m.idempotencyKey.startsWith('ops-telegram_backlog-'))).toHaveLength(1);
});
