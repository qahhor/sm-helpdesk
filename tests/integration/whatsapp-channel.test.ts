import { expect, test } from 'vitest';
import { confirmChannelWebhook } from '@/modules/hdh/api/webhook';
import { syncWhatsAppTemplates } from '@/modules/hdh/api/whatsapp-templates';
import { MemoryWhatsApp, WhatsAppError } from '@/modules/hdh/testing';
import { dispatchOutbox, threadDeliveryStates } from '@/modules/hdn/api/outbox';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { createWhatsAppLinkCode, unlinkWhatsApp } from '@/modules/hdu/api/whatsapp';
import { clientCtx, staffCtx } from './helpers/auth';
import { channelsPerTest, ticketsOfThread } from './helpers/channels';
import { pools } from './helpers/db';
import { deliverWhatsApp, memoryWhatsAppPerTest, PHONE_NUMBER_ID, postWhatsApp, waBody, waStatus, waText, whatsappAccountRow } from './helpers/whatsapp-channel';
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
