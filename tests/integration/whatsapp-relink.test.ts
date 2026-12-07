import { expect, test } from 'vitest';
import { savePrefs } from '@/modules/hdn/api/notifications';
import { dispatchOutbox } from '@/modules/hdn/api/outbox';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { createWhatsAppLinkCode } from '@/modules/hdu/api/whatsapp';
import { clientCtx, staffCtx } from './helpers/auth';
import { channelsPerTest, ticketsOfThread } from './helpers/channels';
import { pools } from './helpers/db';
import { deliverWhatsApp, memoryWhatsAppPerTest, waText, whatsappAccountRow } from './helpers/whatsapp-channel';
import { seedTwoOrgs } from './isolation/fixture';

// Проверка 07.12.2026: перепривязка WhatsApp кодом на другой номер. Шаблон "есть ответ" (CH-35) уходит на номер
// действующей привязки, а не в диалог прежнего номера, у которого остался user_id клиента.

const box = channelsPerTest();
const wa = memoryWhatsAppPerTest();
const OUTBOX = { type: 'system', job: 'outbox.dispatch' } as const;
const serial = Math.floor(Date.now() / 1000) % 1_000_000;

test('привязка номера N1, затем N2: шаблон "есть ответ" по обращению из портала уходит только на N2; прежний диалог для ответа не предлагается', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdh_wa_templates (account_id, name, locale, category, status, variables) values ($1, 'smartup_ticket_answer', 'ru', 'UTILITY', 'APPROVED', 1)`, [account.accountId]);
  const n1 = `998931${String(serial).padStart(6, '0')}`;
  const n2 = `998932${String(serial).padStart(6, '0')}`;
  const client = await clientCtx(f.aUser);
  for (const waId of [n1, n2]) {
    const { code } = (await createWhatsAppLinkCode(client)) as { code: string };
    const msg = waText({ waId }, `SMARTUP ${code}`);
    await deliverWhatsApp(account, msg.body, [`m:${msg.id}`]);
  }
  expect((await pools.root.query(`select external_id, verified from hdu_contact_identities where kind = 'whatsapp' and user_id = $1`, [f.aUser.userId])).rows).toEqual([{ external_id: n2, verified: 'linked' }]);
  // Диалог прежнего номера больше не числится за клиентом: привязка нового номера забирает у него user_id.
  expect((await pools.root.query(`select external_id from hdh_threads where account_id = $1 and user_id = $2 order by external_id`, [account.accountId, f.aUser.userId])).rows.map((r) => r.external_id)).toEqual([n2]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  await savePrefs(client.actor, { own: { email: true, telegram: true, whatsapp: true }, watched: { email: true, telegram: true, whatsapp: false } });

  const care = staffCtx(f.care);
  const portal = f.tickets.aOrg;
  const view = await getAgentTicket(care, portal.number);
  expect(await postStaffMessage(care, { number: portal.number, body: 'Ответ по обращению из портала', internal: false, seenVersion: view!.version })).toEqual({ ok: true });
  const notices = (await pools.root.query(`select t.external_id from hdn_outbox o join hdh_threads t on t.thread_id = o.thread_id where o.ticket_id = $1 and o.template = 'channel_notice'`, [portal.ticketId])).rows;
  expect(notices).toEqual([{ external_id: n2 }]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const templates = wa.api.sent.filter((s) => s.body.type === 'template' && JSON.stringify(s.body).includes(`SUP-${portal.number}`));
  expect(templates.map((s) => s.body.to)).toEqual([n2]);
});

test('номер, опознанный за одним клиентом, привязывает кодом другой: ждущий ответ прежнего владельца пропущен и новому не уходит', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  await pools.root.query(`insert into hdh_wa_templates (account_id, name, locale, category, status, variables) values ($1, 'smartup_ticket_answer', 'ru', 'UTILITY', 'APPROVED', 1)`, [account.accountId]);
  const waId = `998933${String(serial).padStart(6, '0')}`;
  // Клиент A опознан по номеру: обращение в его организации, диалог за ним.
  await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', $2, '', 'linked', now(), 'staff')`, [f.aUser.userId, `+${waId}`]);
  const first = waText({ waId }, 'Вопрос клиента A');
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  const [ticket] = await ticketsOfThread(account.accountId, waId);
  const threadId = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = $2`, [account.accountId, waId])).rows[0].thread_id as string;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  // Окно закрыто: ответ сотрудника ждёт нового сообщения клиента.
  await pools.root.query(`update hdh_threads set last_inbound_on = now() - interval '30 hours' where thread_id = $1`, [threadId]);
  const care = staffCtx(f.care);
  const view = await getAgentTicket(care, ticket.number);
  expect(await postStaffMessage(care, { number: ticket.number, body: 'Ответ только для клиента A', internal: false, seenVersion: view!.version, channelThreadId: threadId })).toEqual({ ok: true });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const replyRow = async () => (await pools.root.query(`select status from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows;
  expect(await replyRow()).toEqual([{ status: 'waiting' }]);

  // Этот же номер привязывает кодом клиент B: диалог теперь его.
  const { code } = (await createWhatsAppLinkCode(await clientCtx(f.bUser))) as { code: string };
  const link = waText({ waId }, `SMARTUP ${code}`);
  await deliverWhatsApp(account, link.body, [`m:${link.id}`]);
  expect((await pools.root.query(`select user_id, verified from hdu_contact_identities where kind = 'whatsapp' and external_id = $1`, [waId])).rows).toEqual([{ user_id: f.bUser.userId, verified: 'linked' }]);
  expect((await pools.root.query(`select user_id from hdh_threads where thread_id = $1`, [threadId])).rows[0].user_id).toBe(f.bUser.userId);
  const hello = waText({ waId }, 'Здравствуйте, это уже другой человек');
  await deliverWhatsApp(account, hello.body, [`m:${hello.id}`]);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(await replyRow()).toEqual([{ status: 'skipped' }]);
  expect(wa.api.sent.some((s) => JSON.stringify(s.body).includes('Ответ только для клиента A'))).toBe(false);
});
