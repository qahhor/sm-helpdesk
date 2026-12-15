import { expect, test } from 'vitest';
import { processInbound, requeueStaleInbound } from '@/modules/hdh/api/jobs';
import { confirmChannelWebhook } from '@/modules/hdh/api/webhook';
import { unlinkOwnWhatsAppEverywhere } from '@/modules/hdh/api/whatsapp-link';
import { syncWhatsAppTemplates } from '@/modules/hdh/api/whatsapp-templates';
import { MemoryWhatsApp, WhatsAppError } from '@/modules/hdh/testing';
import { savePrefs } from '@/modules/hdn/api/notifications';
import { dispatchOutbox, threadDeliveryStates } from '@/modules/hdn/api/outbox';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { createWhatsAppLinkCode, unlinkWhatsApp } from '@/modules/hdu/api/whatsapp';
import { clientCtx, staffCtx } from './helpers/auth';
import { ageTickets, CHANNEL_SYSTEM, channelsPerTest, outboxOf, ticketsOfThread } from './helpers/channels';
import { pools } from './helpers/db';
import { deliverWhatsApp, memoryWhatsAppPerTest, PHONE_NUMBER_ID, postWhatsApp, waBody, waButton, waStatus, waText, whatsappAccountRow } from './helpers/whatsapp-channel';
import { seedTwoOrgs } from './isolation/fixture';

// Веха C5, поток А (ТЗ 19.8, CH-03, CH-31, CH-15, CH-17; C-T1, C-T2, C-T4; решение 0270): номер WhatsApp на общем
// приёме каналов. Подпись тела секретом приложения, подтверждение адреса проверочным кодом, несколько событий в одном
// теле, сверка номера отправителя, ответ сотрудника и состояния доставки.

const box = channelsPerTest();
const wa = memoryWhatsAppPerTest();
const OUTBOX = { type: 'system', job: 'outbox.dispatch' } as const;

test('вебхук: чужая подпись и неверный проверочный код отклоняются одинаково; верный код возвращает число (C-T1)', async () => {
  const account = await whatsappAccountRow();
  const { body } = waText({ waId: '998901110001' }, 'Привет');
  expect((await postWhatsApp(account.key, body, 'чужой-секрет')).status).toBe(404);
  expect((await postWhatsApp('x'.repeat(43), body)).status).toBe(404);
  const confirm = (token: string) =>
    confirmChannelWebhook(new Request(`http://localhost:3000/api/webhooks/channels/${account.key}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=1158201444`), account.key);
  const ok = await confirm(MemoryWhatsApp.VERIFY_TOKEN);
  expect(ok.status).toBe(200);
  expect(await ok.text()).toBe('1158201444');
  expect((await confirm('wrong-token-0000000')).status).toBe(404);
  // Подписанное тело без сообщений (изменения профиля и другие поля): 200, иначе Meta повторяет доставку 36 часов.
  expect((await postWhatsApp(account.key, { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'account_update', value: {} }] }] })).status).toBe(200);
});

test('несколько событий в одном теле пишутся по одному; повтор доставки дублей не создаёт (CH-13, C-T2)', async () => {
  const account = await whatsappAccountRow();
  const one = waText({ waId: '998901110002' }, 'Первое');
  const two = waText({ waId: '998901110003' }, 'Второе');
  const both = waBody({ messages: [...((one.body.entry as { changes: { value: { messages: unknown[] } }[] }[])[0]!.changes[0]!.value.messages), ...((two.body.entry as { changes: { value: { messages: unknown[] } }[] }[])[0]!.changes[0]!.value.messages)] });
  expect((await postWhatsApp(account.key, both)).status).toBe(200);
  expect((await postWhatsApp(account.key, both)).status).toBe(200);
  const rows = await pools.root.query(`select external_event_id from hdh_inbound where account_id = $1 order by external_event_id`, [account.accountId]);
  expect(rows.rows.map((r) => r.external_event_id)).toEqual([`m:${one.id}`, `m:${two.id}`].sort());
});

test('реакция или стикер в одном теле с текстом не роняют приём; события чужого номера не пишутся', async () => {
  const account = await whatsappAccountRow();
  const text = waText({ waId: '998901110013' }, 'Текст рядом с реакцией');
  const messages = (text.body.entry as { changes: { value: { messages: unknown[] } }[] }[])[0]!.changes[0]!.value.messages;
  const ts = String(Math.floor(Date.now() / 1000));
  const reaction = { from: '998901110013', id: `wamid.reaction.${ts}`, timestamp: ts, type: 'reaction', reaction: { message_id: 'wamid.x', emoji: '👍' } };
  const sticker = { from: '998901110013', id: `wamid.sticker.${ts}`, timestamp: ts, type: 'sticker', sticker: { id: 'media-1', mime_type: 'image/webp' } };
  expect((await postWhatsApp(account.key, waBody({ messages: [reaction, ...messages, sticker] }))).status).toBe(200);
  // Тело только с реакцией: 200, иначе Meta повторяет доставку.
  expect((await postWhatsApp(account.key, waBody({ messages: [{ ...reaction, id: `wamid.reaction2.${ts}` }] }))).status).toBe(200);
  // Тот же адрес вебхука, но номер другого бизнес-аккаунта: событие не наше.
  const foreign = waText({ waId: '998901110014' }, 'Чужой номер');
  const foreignBody = JSON.parse(JSON.stringify(foreign.body).replace(PHONE_NUMBER_ID, '555000111222')) as Record<string, unknown>;
  expect((await postWhatsApp(account.key, foreignBody)).status).toBe(200);
  const rows = await pools.root.query(`select external_event_id from hdh_inbound where account_id = $1`, [account.accountId]);
  expect(rows.rows.map((r) => r.external_event_id)).toEqual([`m:${text.id}`]);
});

test('номер пользователя: обращение в его организации с пометкой "личность не подтверждена"; чужой номер: "Неопознанные" (CH-15, C-T4)', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110004', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  const known = waText({ waId: '998901110004', name: 'Алишер' }, 'Не печатается чек');
  await deliverWhatsApp(account, known.body, [`m:${known.id}`]);
  const [mine] = await ticketsOfThread(account.accountId, '998901110004');
  const t = (await pools.root.query(`select org_id, visibility, sender_unconfirmed, source from hdt_tickets where ticket_id = $1`, [mine.ticket_id])).rows[0];
  expect(t).toEqual({ org_id: f.orgA.orgId, visibility: 'private', sender_unconfirmed: true, source: 'whatsapp' });
  const identity = (await pools.root.query(`select verified from hdu_contact_identities where kind = 'whatsapp' and external_id = '998901110004'`)).rows[0];
  expect(identity).toEqual({ verified: 'phone_match' });

  const stranger = waText({ waId: '998901110005' }, 'Кто вы?');
  await deliverWhatsApp(account, stranger.body, [`m:${stranger.id}`]);
  const [guest] = await ticketsOfThread(account.accountId, '998901110005');
  expect((await pools.root.query(`select org_id from hdt_tickets where ticket_id = $1`, [guest.ticket_id])).rows[0].org_id).toBe(SERVICE_ORG_ID);
});

test('ответ сотрудника уходит текстом на номер; состояния доставки и отметка платного сообщения (CH-17)', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110006', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  const first = waText({ waId: '998901110006' }, 'Не работает касса');
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  const [ticket] = await ticketsOfThread(account.accountId, '998901110006');
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = '998901110006'`, [account.accountId])).rows[0].thread_id as string;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const care = staffCtx(f.care);
  const view = await getAgentTicket(care, ticket.number);
  expect(await postStaffMessage(care, { number: ticket.number, body: 'Перезапустите кассу', internal: false, seenVersion: view!.version, channelThreadId: threadId })).toEqual({ ok: true });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = wa.api.sent.find((s) => (s.body.text as { body?: string } | undefined)?.body?.startsWith('Перезапустите кассу'));
  expect(sent).toMatchObject({ phoneNumberId: PHONE_NUMBER_ID, body: { to: '998901110006', type: 'text' } });
  const messageId = (await pools.root.query(`select message_id from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows[0].message_id as string;
  const state = async () => (await threadDeliveryStates(care.actor, [messageId])).get(messageId)?.status;
  expect(await state()).toBe('sent');
  await deliverWhatsApp(account, waStatus(sent!.messageId, 'delivered', { recipient_id: '998901110006', pricing: { billable: true, pricing_model: 'PMP', category: 'service' } }), [`s:${sent!.messageId}:delivered`]);
  expect(await state()).toBe('delivered');
  await deliverWhatsApp(account, waStatus(sent!.messageId, 'read', { recipient_id: '998901110006' }), [`s:${sent!.messageId}:read`]);
  expect(await state()).toBe('read');
});

// Веха CA, поток Б (решение 0312, план CA, решение 10): состояние доставки пришло раньше, чем портал записал ссылку на
// своё сообщение. Строка события остаётся неразобранной, обход каналов разбирает её снова; после третьей попытки без
// ссылки строка закрывается как раньше.

async function replySentWithoutRef(waId: string) {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', $2, '', 'linked', now(), 'staff')`, [f.aUser.userId, `+${waId}`]);
  const first = waText({ waId }, 'Не работает касса');
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  const [ticket] = await ticketsOfThread(account.accountId, waId);
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = $2`, [account.accountId, waId])).rows[0].thread_id as string;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const care = staffCtx(f.care);
  const view = await getAgentTicket(care, ticket.number);
  await postStaffMessage(care, { number: ticket.number, body: 'Перезапустите кассу', internal: false, seenVersion: view!.version, channelThreadId: threadId });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = wa.api.sent.find((s) => (s.body.text as { body?: string } | undefined)?.body?.startsWith('Перезапустите кассу'))!;
  const messageId = (await pools.root.query(`select message_id from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows[0].message_id as string;
  // Ссылка на сообщение ещё не записана: состояние доставки обгоняет её.
  const ref = (await pools.root.query(`delete from hdh_message_refs where external_message_id = $1 returning *`, [sent.messageId])).rows[0];
  const state = async () => (await threadDeliveryStates(care.actor, [messageId])).get(messageId)?.status;
  return { account, sent, ref, state };
}

const inboundRow = async (accountId: string, eventId: string) =>
  (await pools.root.query(`select inbound_id, processed_on, result, attempts from hdh_inbound where account_id = $1 and external_event_id = $2`, [accountId, eventId])).rows[0];

test('19.20 нарушенный порядок: "доставлено" пришло раньше ссылки на сообщение и применяется после её записи', async () => {
  const { account, sent, ref, state } = await replySentWithoutRef('998901110030');
  const eventId = `s:${sent.messageId}:delivered`;
  await deliverWhatsApp(account, waStatus(sent.messageId, 'delivered', { recipient_id: '998901110030', pricing: { billable: true, category: 'service' } }), [eventId]);
  const waiting = await inboundRow(account.accountId, eventId);
  expect(waiting).toMatchObject({ processed_on: null, result: null, attempts: 1 });
  expect(await state()).toBe('sent');
  // Учёт платного сообщения сделан сразу и при повторах не удваивается.
  expect((await pools.root.query(`select count from hdh_channel_usage where account_id = $1`, [account.accountId])).rows).toEqual([{ count: 1 }]);

  // Обход каналов через 30 секунд ставит строку на повторный разбор; до этого срока не ставит.
  const received = (await pools.root.query(`select received_on from hdh_inbound where inbound_id = $1`, [waiting.inbound_id])).rows[0].received_on as Date;
  box.jobs.sent.length = 0;
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date(received.getTime() + 10_000));
  expect(box.jobs.sent.filter((j) => j.data.inboundId === waiting.inbound_id)).toEqual([]);
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date(received.getTime() + 31_000));
  expect(box.jobs.sent.filter((j) => j.data.inboundId === waiting.inbound_id)).toHaveLength(1);

  // Ссылка записана: повторный разбор применяет состояние и закрывает строку.
  await pools.root.query(`insert into hdh_message_refs (ref_id, thread_id, ticket_id, message_id, outbox_id, external_message_id, direction) values ($1, $2, $3, $4, $5, $6, $7)`, [ref.ref_id, ref.thread_id, ref.ticket_id, ref.message_id, ref.outbox_id, ref.external_message_id, ref.direction]);
  expect(await processInbound(CHANNEL_SYSTEM, waiting.inbound_id as string)).toBe('delivery');
  expect(await state()).toBe('delivered');
  expect(await inboundRow(account.accountId, eventId)).toMatchObject({ result: 'delivery', attempts: 2 });
  expect((await inboundRow(account.accountId, eventId)).processed_on).not.toBeNull();
  expect((await pools.root.query(`select count from hdh_channel_usage where account_id = $1`, [account.accountId])).rows).toEqual([{ count: 1 }]);
});

test('19.20 нарушенный порядок: после трёх попыток без ссылки строка состояния доставки закрыта', async () => {
  const { account, sent, state } = await replySentWithoutRef('998901110031');
  const eventId = `s:${sent.messageId}:read`;
  await deliverWhatsApp(account, waStatus(sent.messageId, 'read', { recipient_id: '998901110031' }), [eventId]);
  const { inbound_id: inboundId } = await inboundRow(account.accountId, eventId);
  expect(await processInbound(CHANNEL_SYSTEM, inboundId as string)).toBe('delivery');
  expect(await inboundRow(account.accountId, eventId)).toMatchObject({ processed_on: null, attempts: 2 });
  expect(await processInbound(CHANNEL_SYSTEM, inboundId as string)).toBe('delivery');
  const closed = await inboundRow(account.accountId, eventId);
  expect(closed).toMatchObject({ result: 'delivery', attempts: 3 });
  expect(closed.processed_on).not.toBeNull();
  expect(await state()).toBe('sent');
  // Закрытая строка обходом больше не ставится.
  box.jobs.sent.length = 0;
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date(Date.now() + 10 * 60_000));
  expect(box.jobs.sent.filter((j) => j.data.inboundId === inboundId)).toEqual([]);
});

test('привязка кодом из профиля: "SMARTUP <код>" со своего WhatsApp, письмо, повтор кода не срабатывает (CH-16, C-T3)', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  const { code } = (await createWhatsAppLinkCode(await clientCtx(f.aUser))) as { code: string };
  const msg = waText({ waId: '998901110007', name: 'Алишер' }, `SMARTUP ${code}`);
  await deliverWhatsApp(account, msg.body, [`m:${msg.id}`]);
  expect((await pools.root.query(`select user_id, verified from hdu_contact_identities where kind = 'whatsapp' and external_id = '998901110007'`)).rows).toEqual([{ user_id: f.aUser.userId, verified: 'linked' }]);
  // Код не остаётся в сыром событии.
  expect(JSON.stringify((await pools.root.query(`select raw from hdh_inbound where external_event_id = $1`, [`m:${msg.id}`])).rows[0].raw)).not.toContain(code);
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'whatsapp.linked' and object_id = $1`, [f.aUser.userId])).rows[0].n).toBe(1);
  const again = waText({ waId: '998901110008' }, `SMARTUP ${code}`);
  await deliverWhatsApp(account, again.body, [`m:${again.id}`]);
  expect((await pools.root.query(`select count(*)::int as n from hdu_contact_identities where kind = 'whatsapp' and external_id = '998901110008' and verified = 'linked'`)).rows[0].n).toBe(0);
  // Отвязка в профиле.
  expect(await unlinkWhatsApp(await clientCtx(f.aUser))).toBe(true);
  expect((await pools.root.query(`select count(*)::int as n from hdu_contact_identities where kind = 'whatsapp' and user_id = $1`, [f.aUser.userId])).rows[0].n).toBe(0);
});

test('SC5: ответ через 30 часов не уходит текстом, уходят шаблон "есть ответ" и письмо; новое сообщение клиента присылает ответ (19.20)', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdh_wa_templates (account_id, name, locale, category, status, body, variables) values ($1, 'smartup_ticket_answer', 'ru', 'UTILITY', 'APPROVED', 'По обращению {{1}} есть ответ', 1)`, [account.accountId]);
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110009', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  const first = waText({ waId: '998901110009' }, 'Отчёт не формируется');
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  const [ticket] = await ticketsOfThread(account.accountId, '998901110009');
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = '998901110009'`, [account.accountId])).rows[0].thread_id as string;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  // Прошло 30 часов: окно закрыто.
  await pools.root.query(`update hdh_threads set last_inbound_on = now() - interval '30 hours' where thread_id = $1`, [threadId]);
  const care = staffCtx(f.care);
  const view = await getAgentTicket(care, ticket.number);
  await postStaffMessage(care, { number: ticket.number, body: 'Ответ после закрытия окна', internal: false, seenVersion: view!.version, channelThreadId: threadId });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const texts = () => wa.api.sent.filter((s) => s.body.type === 'text').map((s) => (s.body.text as { body: string }).body);
  expect(texts().some((t) => t.includes('Ответ после закрытия окна'))).toBe(false);
  expect((await pools.root.query(`select status from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows).toEqual([{ status: 'waiting' }]);
  const template = wa.api.sent.find((s) => s.body.type === 'template');
  expect(template?.body).toMatchObject({ type: 'template', template: { name: 'smartup_ticket_answer', language: { code: 'ru' }, components: [{ type: 'body', parameters: [{ type: 'text', text: `SUP-${ticket.number}` }] }] } });
  // Запасное письмо к недоставленному ответу.
  const replyRow = (await pools.root.query(`select outbox_id from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows[0].outbox_id as string;
  expect((await pools.root.query(`select channel from hdn_outbox where fallback_for = $1`, [replyRow])).rows).toEqual([{ channel: 'email' }]);
  // Второй ответ вне окна шаблон не повторяет.
  const again = await getAgentTicket(care, ticket.number);
  await postStaffMessage(care, { number: ticket.number, body: 'Ещё одно уточнение', internal: false, seenVersion: again!.version, channelThreadId: threadId });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(wa.api.sent.filter((s) => s.body.type === 'template')).toHaveLength(1);

  // Клиент пишет: окно открылось, бот присылает сохранённые ответы по порядку.
  const back = waText({ waId: '998901110009' }, 'Я здесь');
  await deliverWhatsApp(account, back.body, [`m:${back.id}`]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sentTexts = texts();
  const a = sentTexts.findIndex((t) => t.includes('Ответ после закрытия окна'));
  const b = sentTexts.findIndex((t) => t.includes('Ещё одно уточнение'));
  expect(a).toBeGreaterThanOrEqual(0);
  expect(b).toBeGreaterThan(a);
});

test('ошибка окна 131047 от Meta: диалог не блокируется, ответ ждёт окна', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110010', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  const first = waText({ waId: '998901110010' }, 'Вопрос');
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  const [ticket] = await ticketsOfThread(account.accountId, '998901110010');
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = '998901110010'`, [account.accountId])).rows[0].thread_id as string;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  wa.api.failNext = [new WhatsAppError('отправку', 400, 131047)];
  const care = staffCtx(f.care);
  const view = await getAgentTicket(care, ticket.number);
  await postStaffMessage(care, { number: ticket.number, body: 'Ответ на границе окна', internal: false, seenVersion: view!.version, channelThreadId: threadId });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect((await pools.root.query(`select status from hdh_threads where thread_id = $1`, [threadId])).rows[0].status).toBe('active');
  expect((await pools.root.query(`select status from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows).toEqual([{ status: 'waiting' }]);
});

test('шаблоны синхронизируются с Meta: новые, изменённые и удалённые; без утверждённого шаблона после окна только письмо (CH-33)', async () => {
  const account = await whatsappAccountRow();
  wa.api.catalog = [
    { name: 'smartup_ticket_answer', language: 'ru', category: 'UTILITY', status: 'PENDING', body: 'По обращению {{1}} есть ответ', variables: 1 },
    { name: 'smartup_ticket_answer', language: 'uz', category: 'UTILITY', status: 'APPROVED', body: '{{1}} javob bor', variables: 1 },
    { name: 'old_promo', language: 'ru', category: 'MARKETING', status: 'REJECTED', body: 'x', variables: 0 },
  ];
  expect(await syncWhatsAppTemplates()).toBe(3);
  wa.api.catalog = wa.api.catalog.filter((t) => t.name !== 'old_promo').map((t) => (t.language === 'ru' ? { ...t, status: 'APPROVED' } : t));
  await syncWhatsAppTemplates();
  const rows = (await pools.root.query(`select name, locale, status from hdh_wa_templates where account_id = $1 order by locale`, [account.accountId])).rows;
  expect(rows).toEqual([
    { name: 'smartup_ticket_answer', locale: 'ru', status: 'APPROVED' },
    { name: 'smartup_ticket_answer', locale: 'uz', status: 'APPROVED' },
  ]);
});

test('учёт платных сообщений по категориям; на 100% предела WhatsApp не отправляет, ответ уходит письмом (CH-34, C-T10)', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`delete from hdc_settings where code like 'whatsapp.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('whatsapp.prices', '{"service": 0.5, "utility": 0.25}'::jsonb), ('whatsapp.monthly_limit_usd', '1'::jsonb)`);
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110011', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  const first = waText({ waId: '998901110011' }, 'Вопрос о расходах');
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  const [ticket] = await ticketsOfThread(account.accountId, '998901110011');
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = '998901110011'`, [account.accountId])).rows[0].thread_id as string;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  // Две платные доставки по 0,5 доллара: 100% предела в 1 доллар.
  for (const id of ['wamid.paid.1', 'wamid.paid.2'])
    await deliverWhatsApp(account, waStatus(id, 'delivered', { recipient_id: '998901110011', pricing: { billable: true, category: 'service' } }), [`s:${id}:delivered`]);
  // Бесплатное не считается.
  await deliverWhatsApp(account, waStatus('wamid.free.1', 'delivered', { recipient_id: '998901110011', pricing: { billable: false, category: 'service' } }), ['s:wamid.free.1:delivered']);
  expect((await pools.root.query(`select category, count, est_cost::text from hdh_channel_usage where account_id = $1`, [account.accountId])).rows).toEqual([{ category: 'service', count: 2, est_cost: '1.0000' }]);
  const before = wa.api.sent.length;
  const care = staffCtx(f.care);
  const view = await getAgentTicket(care, ticket.number);
  await postStaffMessage(care, { number: ticket.number, body: 'Ответ на пределе', internal: false, seenVersion: view!.version, channelThreadId: threadId });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(wa.api.sent.length).toBe(before);
  const row = (await pools.root.query(`select outbox_id, status from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows[0];
  expect(row.status).toBe('skipped');
  expect((await pools.root.query(`select channel from hdn_outbox where fallback_for = $1`, [row.outbox_id])).rows).toEqual([{ channel: 'email' }]);
  await pools.root.query(`delete from hdc_settings where code like 'whatsapp.%'`);
});

test('согласие (CH-35): без него ответ по обращению из портала в WhatsApp не уходит; с ним шаблон "есть ответ" и запись в журнале', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdh_wa_templates (account_id, name, locale, category, status, variables) values ($1, 'smartup_ticket_answer', 'ru', 'UTILITY', 'APPROVED', 1)`, [account.accountId]);
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', '+998901110012', '', 'linked', now(), 'staff')`, [f.aUser.userId]);
  // Клиент однажды писал в WhatsApp: диалог есть, номер опознан.
  const hello = waText({ waId: '998901110012' }, 'Здравствуйте');
  await deliverWhatsApp(account, hello.body, [`m:${hello.id}`]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const care = staffCtx(f.care);
  const portalTicket = f.tickets.aOrg;
  const reply = async (body: string) => {
    const view = await getAgentTicket(care, portalTicket.number);
    await postStaffMessage(care, { number: portalTicket.number, body, internal: false, seenVersion: view!.version });
    await dispatchOutbox(OUTBOX, new Date(), box.provider);
  };
  const templates = () => wa.api.sent.filter((s) => s.body.type === 'template' && JSON.stringify(s.body).includes(`SUP-${portalTicket.number}`));
  await reply('Ответ без согласия');
  expect(templates()).toHaveLength(0);
  await savePrefs((await clientCtx(f.aUser)).actor, { own: { email: true, telegram: true, whatsapp: true }, watched: { email: true, telegram: true, whatsapp: false } });
  expect((await pools.root.query(`select diff from hdc_audit_log where action = 'notify.channels_changed' and object_id = $1 order by created_on desc limit 1`, [f.aUser.userId])).rows[0].diff).toMatchObject({ own: { to: { whatsapp: true } } });
  await reply('Ответ с согласием');
  expect(templates()).toHaveLength(1);
});

// --- Правки по проверке C5 ---

async function waThread(f: Awaited<ReturnType<typeof seedTwoOrgs>>, account: { accountId: string; key: string }, waId: string) {
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', $2, '', 'linked', now(), 'staff')`, [f.aUser.userId, `+${waId}`]);
  const first = waText({ waId }, 'Вопрос');
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  const [ticket] = await ticketsOfThread(account.accountId, waId);
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = $2`, [account.accountId, waId])).rows[0].thread_id as string;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  return { ticket: ticket!, threadId };
}

const withTimestamp = (body: Record<string, unknown>, seconds: number) => JSON.parse(JSON.stringify(body).replace(/"timestamp":"[0-9]+"/, `"timestamp":"${seconds}"`)) as Record<string, unknown>;

test('131047 в состоянии доставки: ответ ждёт окна, клиенту шаблон "есть ответ", ошибкой не считается', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdh_wa_templates (account_id, name, locale, category, status, variables) values ($1, 'smartup_ticket_answer', 'ru', 'UTILITY', 'APPROVED', 1)`, [account.accountId]);
  const { ticket, threadId } = await waThread(f, account, '998901110020');
  const care = staffCtx(f.care);
  const view = await getAgentTicket(care, ticket.number);
  await postStaffMessage(care, { number: ticket.number, body: 'Ответ, который не дошёл', internal: false, seenVersion: view!.version, channelThreadId: threadId });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = wa.api.sent.find((s) => (s.body.text as { body?: string } | undefined)?.body?.startsWith('Ответ, который не дошёл'));
  await deliverWhatsApp(account, waStatus(sent!.messageId, 'failed', { recipient_id: '998901110020', errors: [{ code: 131047, title: 'Re-engagement message' }] }), [`s:${sent!.messageId}:failed`]);
  expect((await pools.root.query(`select status from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows).toEqual([{ status: 'waiting' }]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(wa.api.sent.filter((s) => s.body.type === 'template')).toHaveLength(1);
});

test('окно считается от времени сообщения, а не от разбора; позднее событие окно не сдвигает назад', async () => {
  const account = await whatsappAccountRow();
  const threeHoursAgo = Math.floor(Date.now() / 1000) - 3 * 3600;
  const hours = async () => Number((await pools.root.query(`select extract(epoch from now() - last_inbound_on) / 3600 as h from hdh_threads where account_id = $1 and external_id = '998901110021'`, [account.accountId])).rows[0].h);
  const old = waText({ waId: '998901110021' }, 'Старое сообщение');
  await deliverWhatsApp(account, withTimestamp(old.body, threeHoursAgo), [`m:${old.id}`]);
  expect(await hours()).toBeGreaterThan(2.9);
  const fresh = waText({ waId: '998901110021' }, 'Новое');
  await deliverWhatsApp(account, fresh.body, [`m:${fresh.id}`]);
  expect(await hours()).toBeLessThan(0.1);
  const older = waText({ waId: '998901110021' }, 'Ещё старое');
  await deliverWhatsApp(account, withTimestamp(older.body, threeHoursAgo), [`m:${older.id}`]);
  expect(await hours()).toBeLessThan(0.1);
});

test('код привязки затирается и в выключенном канале; учёт платного сообщения при повторе задачи не удваивается', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow('disabled');
  const { code } = (await createWhatsAppLinkCode(await clientCtx(f.aUser))) as { code: string };
  const msg = waText({ waId: '998901110022' }, `SMARTUP ${code}`);
  await deliverWhatsApp(account, msg.body, [`m:${msg.id}`]);
  expect(JSON.stringify((await pools.root.query(`select raw from hdh_inbound where external_event_id = $1`, [`m:${msg.id}`])).rows[0].raw)).not.toContain(code);

  // Тот же номер снова включён.
  await pools.root.query(`update hdh_accounts set status = 'active' where account_id = $1`, [account.accountId]);
  const live = account;
  await deliverWhatsApp(live, waStatus('wamid.paid.retry', 'delivered', { recipient_id: '998901110022', pricing: { billable: true, category: 'service' } }), ['s:wamid.paid.retry:delivered']);
  // Задача разбора повторилась после сбоя: строка снова не разобрана.
  const row = (await pools.root.query(`update hdh_inbound set processed_on = null, result = null where account_id = $1 and external_event_id = 's:wamid.paid.retry:delivered' returning inbound_id`, [live.accountId])).rows[0];
  await processInbound(CHANNEL_SYSTEM, row.inbound_id as string);
  expect((await pools.root.query(`select count from hdh_channel_usage where account_id = $1`, [live.accountId])).rows).toEqual([{ count: 1 }]);
});

test('отвязка: диалог больше не клиента, ждущие окна ответы не уходят; без связи с обращением шаблон только с согласия', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdh_wa_templates (account_id, name, locale, category, status, variables) values ($1, 'smartup_ticket_answer', 'ru', 'UTILITY', 'APPROVED', 1)`, [account.accountId]);
  const { threadId } = await waThread(f, account, '998901110023');
  // Привязка кодом: личный диалог автора, не связанный с обращением, принимает ответы только с полной привязкой
  // (проверка 07.12.2026); диалог, опознанный по номеру, отвечает лишь по обращениям, созданным в нём.
  const { code } = (await createWhatsAppLinkCode(await clientCtx(f.aUser))) as { code: string };
  const link = waText({ waId: '998901110023' }, `SMARTUP ${code}`);
  await deliverWhatsApp(account, link.body, [`m:${link.id}`]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  // Ответ по обращению из портала в личный диалог автора, окно закрыто, согласия нет: шаблона нет, ответ ждёт.
  await pools.root.query(`update hdh_threads set last_inbound_on = now() - interval '30 hours' where thread_id = $1`, [threadId]);
  const care = staffCtx(f.care);
  const portalTicket = f.tickets.aOrg;
  const view = await getAgentTicket(care, portalTicket.number);
  await postStaffMessage(care, { number: portalTicket.number, body: 'Ответ в личный диалог', internal: false, seenVersion: view!.version, channelThreadId: threadId });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const portalRow = async () => (await pools.root.query(`select o.status from hdn_outbox o join hdt_tickets t on t.ticket_id = o.ticket_id where o.thread_id = $1 and o.template = 'channel_reply' and t.number = $2`, [threadId, portalTicket.number])).rows;
  expect(wa.api.sent.filter((s) => s.body.type === 'template' && JSON.stringify(s.body).includes(`SUP-${portalTicket.number}`))).toHaveLength(0);
  expect(await portalRow()).toEqual([{ status: 'waiting' }]);
  // Отвязка в профиле: диалог забывает клиента, ждущий ответ не уйдёт.
  expect(await unlinkOwnWhatsAppEverywhere(await clientCtx(f.aUser))).toBe(true);
  expect((await pools.root.query(`select user_id from hdh_threads where thread_id = $1`, [threadId])).rows[0].user_id).toBeNull();
  expect(await portalRow()).toEqual([{ status: 'skipped' }]);
});

// Веха CA, поток А (ТЗ 19.20, строки C-I3 и C-I4 для WhatsApp; чек-лист запуска, раздел 5; решение 0311).

const phoneIdentity = (userId: string, waId: string) =>
  pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', $2, '', 'linked', now(), 'staff')`, [userId, `+${waId}`]);
const waNotices = async (accountId: string, waId: string) => (await outboxOf(accountId, waId)).filter((o) => o.template === 'channel_notice').map((o) => o.payload);
const messageCount = (ticketId: string) => pools.root.query(`select count(*)::int as n from hdt_ticket_messages where ticket_id = $1`, [ticketId]).then((r) => r.rows[0].n as number);

test('C-I3: опознанный по номеру в WhatsApp видит в "Мои обращения" только обращения своего диалога', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await phoneIdentity(f.aUser.userId, '998901130001');
  await phoneIdentity(f.aAdmin.userId, '998901130002');
  // Коллега той же организации пишет со своего номера.
  const colleague = waText({ waId: '998901130002' }, 'Обращение коллеги');
  await deliverWhatsApp(account, colleague.body, [`m:${colleague.id}`]);
  const [colleagueTicket] = await ticketsOfThread(account.accountId, '998901130002');
  const first = waText({ waId: '998901130001' }, 'Не печатается чек');
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  const [own] = await ticketsOfThread(account.accountId, '998901130001');
  expect((await pools.root.query(`select sender_unconfirmed from hdt_tickets where ticket_id = $1`, [own.ticket_id])).rows[0].sender_unconfirmed).toBe(true);

  // Кнопка меню приходит текстом: "Мои обращения". Обращения aUser из портала (aOrg, aMine) и обращение коллеги не видны.
  const my = waText({ waId: '998901130001' }, 'Мои обращения');
  expect(await deliverWhatsApp(account, my.body, [`m:${my.id}`])).toEqual(['command']);
  const answer = (await waNotices(account.accountId, '998901130001')).at(-1);
  expect(answer).toMatchObject({ notice: 'my', tickets: [{ number: own.number }] });
  const shown = JSON.stringify(answer);
  for (const hidden of [f.tickets.aOrg.number, f.tickets.aMine.number, f.tickets.aPrivate.number, colleagueTicket.number]) expect(shown).not.toContain(`"number":${hidden}`);
});

test('C-I4: чужой номер обращения в WhatsApp отвечает так же, как несуществующий, и ничего не пишет', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  const foreign = f.tickets.bOrg;
  const before = await messageCount(foreign.ticketId);
  // Гость (номер неизвестен порталу) подставляет номер чужого обращения в ответ кнопкой.
  for (const data of [`t:${foreign.number}`, 't:999999999']) {
    const press = waButton({ waId: '998901130009' }, data);
    expect(await deliverWhatsApp(account, press.body, [`m:${press.id}`]), data).toEqual(['button']);
  }
  const [guestForeign, guestMissing] = await waNotices(account.accountId, '998901130009');
  expect(guestForeign).toEqual(guestMissing);

  // Опознанный по номеру клиент другой организации, у которого бот ждёт выбора обращения, тоже не может выбрать чужое.
  await phoneIdentity(f.aUser.userId, '998901130008');
  const first = waText({ waId: '998901130008' }, 'Своё обращение');
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  const [own] = await ticketsOfThread(account.accountId, '998901130008');
  await ageTickets([own.ticket_id]);
  const next = waText({ waId: '998901130008' }, 'Подкинуть в чужое');
  expect(await deliverWhatsApp(account, next.body, [`m:${next.id}`])).toEqual(['awaiting_choice']);
  for (const data of [`t:${foreign.number}`, 't:999999999']) {
    const press = waButton({ waId: '998901130008' }, data);
    expect(await deliverWhatsApp(account, press.body, [`m:${press.id}`]), data).toEqual(['button']);
  }
  const [clientForeign, clientMissing] = (await waNotices(account.accountId, '998901130008')).slice(-2);
  expect(clientForeign).toEqual(clientMissing);
  expect(await messageCount(foreign.ticketId)).toBe(before);
  expect((await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and body = 'Подкинуть в чужое'`, [foreign.ticketId])).rows).toEqual([]);
});
