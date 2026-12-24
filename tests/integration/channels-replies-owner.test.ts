import { expect, test } from 'vitest';
import { replyChannelChoice } from '@/modules/hdh/api/replies';
import { dispatchOutbox } from '@/modules/hdn/api/outbox';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { resolveChannelSender, saveMessengerPhone } from '@/modules/hdu/api/channel-senders';
import { removeOwnPhone, setMemberPhone } from '@/modules/hdu/api/phones';
import { unlinkTelegram } from '@/modules/hdu/api/telegram';
import { clientCtx, staffCtx } from './helpers/auth';
import { channelsPerTest, deliver, linkTestIdentity, outboxOf, testAccount, ticketsOfThread, uid } from './helpers/channels';
import { pools } from './helpers/db';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { botNotices, deliverTelegram, telegramAccountRow, tgButton, tgMessage } from './helpers/telegram-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Проверка 07.12.2026: ответы и права не остаются у мессенджера, который уже не принадлежит клиенту. Отвязанный
// Telegram в поле ответа не предлагается и ответ в него не ставится; диалог, опознанный только по номеру, получает
// ответы лишь по обращениям, созданным в нём; смена или удаление номера отзывает опознание по номеру.

const box = channelsPerTest();
const tg = memoryBotPerTest();
const OUTBOX = { type: 'system', job: 'outbox.dispatch' } as const;
let nextId = 660_000 + (Math.floor(Date.now() / 1000) % 100_000);

const threadOf = async (accountId: string, externalId: string) =>
  (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = $2`, [accountId, externalId])).rows[0].thread_id as string;

async function reply(f: Fixture, number: number, body: string, channelThreadId: string | null) {
  const care = staffCtx(f.care);
  const view = await getAgentTicket(care, number);
  if (!view) throw new Error('обращение не найдено');
  return postStaffMessage(care, { number, body, internal: false, seenVersion: view.version, channelThreadId });
}

const choiceOf = (f: Fixture, ticket: { ticketId: string; orgId: string }, authorId: string) =>
  replyChannelChoice(f.care.actor, { ticketId: ticket.ticketId, authorId, lastClientFromChannel: true, visibility: 'private', orgId: ticket.orgId });

test('отвязанный Telegram: диалог в поле ответа не предлагается, ответ в него не ставится, ответ в портал работает', async () => {
  const f = await seedTwoOrgs();
  const account = await telegramAccountRow();
  const from = { id: ++nextId, first_name: 'Алишер' };
  await linkTelegramFixture(f.aUser, from.id);
  await deliverTelegram(account, tgMessage(from, 'Не печатается чек на кассе'));
  // Новое обращение в диалоге создаётся после ответа на вопрос о влиянии (веха C1).
  const impact = (await botNotices(account.accountId, from.id)).filter((n) => n.template === 'channel_notice').at(-1)?.payload as { notice: string; anchor: string };
  expect(impact.notice).toBe('impact');
  await deliverTelegram(account, tgButton(from, `i:minor:${impact.anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  expect(ticket).toBeDefined();
  const threadId = await threadOf(account.accountId, String(from.id));
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const own = { ticketId: ticket.ticket_id as string, orgId: ticket.org_id as string };
  expect((await choiceOf(f, own, f.aUser.userId)).options.map((o) => o.threadId)).toEqual([threadId]);

  await unlinkTelegram(await clientCtx(f.aUser));
  const after = await choiceOf(f, own, f.aUser.userId);
  expect(after.options).toEqual([]);
  expect(after.defaultThreadId).toBeNull();
  await expect(reply(f, ticket.number, 'Ответ в отвязанный Telegram', threadId)).rejects.toMatchObject({ code: 'channel_unavailable' });
  expect((await pools.root.query(`select count(*)::int as n from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows[0].n).toBe(0);
  expect(await reply(f, ticket.number, 'Только в портал', null)).toEqual({ ok: true });
});

test('диалог, опознанный только по номеру: ответ по обращению из портала в него не предлагается и не уходит; по обращению из диалога уходит', async () => {
  const f = await seedTwoOrgs();
  const account = await testAccount();
  const chat = uid('pm');
  await linkTestIdentity(f.aUser.userId, chat, 'phone_match');
  await deliver(account, { chat, text: 'Вопрос из мессенджера' });
  const [inDialog] = await ticketsOfThread(account.accountId, chat);
  expect(inDialog?.author_id).toBe(f.aUser.userId);
  const threadId = await threadOf(account.accountId, chat);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const portal = f.tickets.aOrg;

  expect((await choiceOf(f, { ticketId: portal.ticketId, orgId: f.orgA.orgId }, f.aUser.userId)).options).toEqual([]);
  await expect(reply(f, portal.number, 'Ответ по обращению из портала', threadId)).rejects.toMatchObject({ code: 'channel_unavailable' });
  expect((await outboxOf(account.accountId, chat)).filter((o) => o.template === 'channel_reply')).toEqual([]);

  // Обращение, созданное в этом диалоге, отвечается в нём как раньше.
  expect((await choiceOf(f, { ticketId: inDialog.ticket_id, orgId: inDialog.org_id }, f.aUser.userId)).options.map((o) => o.threadId)).toEqual([threadId]);
  expect(await reply(f, inDialog.number, 'Ответ по обращению из диалога', threadId)).toEqual({ ok: true });

  // Полная привязка: личный диалог автора предлагается и для обращения из портала.
  await pools.root.query(`update hdu_contact_identities set verified = 'linked' where kind = 'test' and external_id = $1`, [chat]);
  expect((await choiceOf(f, { ticketId: portal.ticketId, orgId: f.orgA.orgId }, f.aUser.userId)).options.map((o) => o.threadId)).toEqual([threadId]);
  expect(await reply(f, portal.number, 'Ответ в личный диалог автора', threadId)).toEqual({ ok: true });
});

const phoneMatch = (userId: string, kind: 'telegram' | 'whatsapp', externalId: string) =>
  pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, $2, $3, 'Клиент', 'phone_match', now(), 'messenger')`, [userId, kind, externalId]);
const stateOf = async (kind: 'telegram' | 'whatsapp', externalId: string) => (await resolveChannelSender({ kind, externalId })).state;
const unlinkedBy = async (userId: string) =>
  (await pools.root.query(`select action, diff from hdc_audit_log where object_id = $1 and action in ('telegram.unlinked', 'whatsapp.unlinked') order by action`, [userId])).rows;

test('сотрудник меняет или снимает номер: опознание по номеру в Telegram и WhatsApp отзывается, запись в журнале; тот же номер ничего не отзывает', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  const wa = `99890${++nextId}`;
  const tgId = String(++nextId);
  await setMemberPhone(care, { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: `+${wa}` });
  await phoneMatch(f.aUser.userId, 'whatsapp', wa);
  await phoneMatch(f.aUser.userId, 'telegram', tgId);
  // Тот же номер записан ещё раз: опознание остаётся.
  await setMemberPhone(care, { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: `+${wa}` });
  expect(await stateOf('whatsapp', wa)).toBe('phone_match');
  await setMemberPhone(care, { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: `+99871${++nextId}` });
  expect(await stateOf('whatsapp', wa)).toBe('guest');
  expect(await stateOf('telegram', tgId)).toBe('guest');
  expect(await unlinkedBy(f.aUser.userId)).toEqual([
    { action: 'telegram.unlinked', diff: { reason: 'phone_changed' } },
    { action: 'whatsapp.unlinked', diff: { reason: 'phone_changed' } },
  ]);

  // Номер снят совсем.
  const wa2 = `99890${++nextId}`;
  await setMemberPhone(care, { orgId: f.orgA.orgId, userId: f.aAdmin.userId, phone: `+${wa2}` });
  await phoneMatch(f.aAdmin.userId, 'whatsapp', wa2);
  await setMemberPhone(care, { orgId: f.orgA.orgId, userId: f.aAdmin.userId, phone: '' });
  expect(await stateOf('whatsapp', wa2)).toBe('guest');
});

test('клиент удаляет свой номер или делится другим номером в мессенджере: опознание по номеру отзывается; полная привязка остаётся', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  const wa = `99890${++nextId}`;
  const tgId = String(++nextId);
  await setMemberPhone(care, { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: `+${wa}` });
  await phoneMatch(f.aUser.userId, 'whatsapp', wa);
  await linkTelegramFixture(f.aUser, Number(tgId));
  expect(await removeOwnPhone(await clientCtx(f.aUser))).toBe(true);
  expect(await stateOf('whatsapp', wa)).toBe('guest');
  expect(await stateOf('telegram', tgId)).toBe('linked');
  expect(await unlinkedBy(f.aUser.userId)).toEqual([{ action: 'whatsapp.unlinked', diff: { reason: 'phone_changed' } }]);

  const wa2 = `99890${++nextId}`;
  await setMemberPhone(care, { orgId: f.orgB.orgId, userId: f.bUser.userId, phone: `+${wa2}` });
  await phoneMatch(f.bUser.userId, 'whatsapp', wa2);
  expect(await saveMessengerPhone(f.bUser.userId, `+99871${++nextId}`)).toBe('saved');
  expect(await stateOf('whatsapp', wa2)).toBe('guest');
});

test('SRCH1: даже в очереди правильного диалога Telegram внутренняя заметка вместо ответа не отправляется', async () => {
  const f = await seedTwoOrgs();
  const account = await telegramAccountRow();
  const from = { id: ++nextId, first_name: 'Алишер' };
  await linkTelegramFixture(f.aUser, from.id);
  await deliverTelegram(account, tgMessage(from, 'Где найти отчёт?'));
  const threadId = await threadOf(account.accountId, String(from.id));
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const ticket = f.tickets.aOrg;
  expect((await choiceOf(f, { ...ticket, orgId: f.orgA.orgId }, f.aUser.userId)).options.map(o => o.threadId)).toContain(threadId);
  expect(await reply(f, ticket.number, 'Ответ по обращению', threadId)).toEqual({ ok: true });
  const queued = await pools.root.query(
    `update hdn_outbox set message_id = (
       select message_id from hdt_ticket_messages where ticket_id = $1 and is_internal limit 1
     ) where ticket_id = $1 and thread_id = $2 and template = 'channel_reply' returning outbox_id, message_id`,
    [ticket.ticketId, threadId],
  );
  expect(queued.rows).toHaveLength(1);
  expect(queued.rows[0].message_id).toBeTruthy();
  const before = tg.bot.sent.length;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(tg.bot.sent).toHaveLength(before);
  expect((await pools.root.query('select status from hdn_outbox where outbox_id = $1', [queued.rows[0].outbox_id])).rows).toEqual([{ status: 'skipped' }]);
});

test('ответ уже стоит в очереди, затем Telegram отвязан: при обработке очереди ответ не уходит, строка пропущена', async () => {
  const f = await seedTwoOrgs();
  const account = await telegramAccountRow();
  const from = { id: ++nextId, first_name: 'Алишер' };
  await linkTelegramFixture(f.aUser, from.id);
  await deliverTelegram(account, tgMessage(from, 'Не открывается отчёт по складу'));
  const impact = (await botNotices(account.accountId, from.id)).filter((n) => n.template === 'channel_notice').at(-1)?.payload as { notice: string; anchor: string };
  await deliverTelegram(account, tgButton(from, `i:minor:${impact.anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const threadId = await threadOf(account.accountId, String(from.id));
  await dispatchOutbox(OUTBOX, new Date(), box.provider);

  // Ответ поставлен в очередь, пока Telegram привязан; отвязка раньше, чем очередь его отправила.
  expect(await reply(f, ticket.number, 'Ответ, который не должен уйти', threadId)).toEqual({ ok: true });
  const queued = async () => (await pools.root.query(`select status from hdn_outbox where thread_id = $1 and template = 'channel_reply'`, [threadId])).rows;
  expect(await queued()).toEqual([{ status: 'queued' }]);
  await unlinkTelegram(await clientCtx(f.aUser));
  const before = tg.bot.sent.length;
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(JSON.stringify(tg.bot.sent.slice(before))).not.toContain('Ответ, который не должен уйти');
  expect(await queued()).toEqual([{ status: 'skipped' }]);
});

test('гость: ответ по обращению в "Неопознанных" уходит в его диалог как раньше (перепроверка владельца его не касается)', async () => {
  const f = await seedTwoOrgs();
  const account = await testAccount();
  const chat = uid('guest');
  await deliver(account, { chat, text: 'Вопрос от гостя' });
  const [ticket] = await ticketsOfThread(account.accountId, chat);
  const threadId = await threadOf(account.accountId, chat);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(await reply(f, ticket.number, 'Ответ гостю', threadId)).toEqual({ ok: true });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect((await outboxOf(account.accountId, chat)).filter((o) => o.template === 'channel_reply').map((o) => o.status)).toEqual(['sent']);
});
