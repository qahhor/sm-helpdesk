import { afterEach, beforeEach, expect, test } from 'vitest';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { bindGroup, channelGroups, setGroupLang, unbindGroup } from '@/modules/hdh/api/groups';
import { replyChannelChoice } from '@/modules/hdh/api/replies';
import { TelegramError } from '@/modules/hdn/api';
import { dispatchOutbox } from '@/modules/hdn/api/outbox';
import { postAiMessage } from '@/modules/hdt/api/ai';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { getAgentTicket, postStaffMessage, setStatus } from '@/modules/hdt/api';
import { staffCtx } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { asActor, pools } from './helpers/db';
import { article, readerStaff } from './helpers/kb-reader';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { botNotices, deliverTelegram, telegramAccountRow } from './helpers/telegram-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C2 (план C2; решение 0263): группы проектов в Telegram. Привязка care и admin (CH-24, C-T5, C-I9), обращение
// явным действием (CH-25), цепочка и хранение только сообщений обращений (CH-27, C-T7), публикация в группу только
// по её обращениям (CH-28, C-T6, C-I7), статусы в цепочку (SC2), AI-помощник один раз без кнопок (19.7.7).

const box = channelsPerTest();
const tg = memoryBotPerTest();
const OUTBOX = { type: 'system', job: 'outbox.dispatch' } as const;
const AI = { type: 'system', job: 'ai.first_line' } as const;
let f: Fixture;
let nextId = 550_000;
let groupSerial = 1_000_000;
let updateSerial = 7_000_000;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setAiClientForTests(new StubAiClient());
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb)`);
});
afterEach(() => setAiClientForTests());

type User = { id: number; first_name: string; is_bot?: boolean };
const person = (name = 'Дилшод'): User => ({ id: ++nextId, first_name: name });
const userOf = (u: User) => ({ id: u.id, is_bot: u.is_bot ?? false, first_name: u.first_name });

function groupMessage(chat: number, from: User, text: string | undefined, extra: Record<string, unknown> = {}) {
  const id = ++updateSerial;
  return { update_id: id, message: { message_id: id, from: userOf(from), chat: { id: chat, type: 'supergroup', title: 'Клиент А + Smartup' }, date: Math.floor(Date.now() / 1000), ...(text !== undefined ? { text } : {}), ...extra } };
}
const member = (chat: number, from: User, status: string) => ({
  update_id: ++updateSerial,
  my_chat_member: { chat: { id: chat, type: 'supergroup', title: 'Клиент А + Smartup' }, from: userOf(from), date: Math.floor(Date.now() / 1000), new_chat_member: { status, user: { id: 1, is_bot: true, first_name: 'hub' } } },
});
/** Ответ командой на сообщение: Telegram кладёт исходное сообщение в reply_to_message. */
const replyCommand = (chat: number, from: User, command: string, original: { message: { message_id: number; from: unknown; text?: string } }) =>
  groupMessage(chat, from, command, { reply_to_message: { message_id: original.message.message_id, from: original.message.from, text: original.message.text } });

const threadOf = async (accountId: string, chat: number) =>
  (await pools.root.query(`select thread_id, org_id, status, settings from hdh_threads where account_id = $1 and external_id = $2`, [accountId, String(chat)])).rows[0];
const kinds = async (accountId: string, chat: number) => (await botNotices(accountId, chat)).map((n) => String(n.payload.notice ?? n.template));
const ticketsOfGroup = async (threadId: string) =>
  (await pools.root.query(`select t.ticket_id, t.number::int as number, t.org_id, t.author_id, t.visibility, t.source, t.description from hdh_ticket_links l join hdt_tickets t on t.ticket_id = l.ticket_id where l.thread_id = $1 order by t.created_on`, [threadId])).rows;

async function boundGroup() {
  const account = await telegramAccountRow();
  const chat = -(++groupSerial);
  await deliverTelegram(account, member(chat, person('Админ группы'), 'member'));
  const thread = await threadOf(account.accountId, chat);
  await bindGroup(staffCtx(f.care), { threadId: thread.thread_id, orgId: f.orgA.orgId });
  return { account, chat, threadId: thread.thread_id as string };
}

test('бот в группе: приветствие без привязки, предупреждение о правах администратора, удаление закрывает диалог (CH-55)', async () => {
  const account = await telegramAccountRow();
  const chat = -(++groupSerial);
  expect((await deliverTelegram(account, member(chat, person(), 'member'))).result).toBe('command');
  const thread = await threadOf(account.accountId, chat);
  expect(thread).toMatchObject({ status: 'active', org_id: null });
  expect(thread.settings.title).toBe('Клиент А + Smartup');
  await deliverTelegram(account, member(chat, person(), 'administrator'));
  expect((await threadOf(account.accountId, chat)).settings.botAdmin).toBe(true);
  await deliverTelegram(account, member(chat, person(), 'kicked'));
  expect((await threadOf(account.accountId, chat)).status).toBe('closed');
  expect(await kinds(account.accountId, chat)).toEqual(['group_hello', 'group_admin']);
});

test('CA-S3: привязка группы, где у бота права администратора, отказана с записью аудита (по событию участия и по getChatMember); права сняли - привязка проходит (CH-55)', async () => {
  const account = await telegramAccountRow();
  const chat = -(++groupSerial);
  await deliverTelegram(account, member(chat, person(), 'administrator'));
  const { thread_id: threadId } = await threadOf(account.accountId, chat);
  const refusals = async () => (await pools.root.query(`select actor_id, diff from hdc_audit_log where action = 'channel.group_refused' and object_id = $1 order by created_on`, [threadId])).rows;
  // Последнее событие участия: бот администратор, Telegram на getChatMember отвечает так же.
  tg.bot.chatMembers.set(String(chat), 'administrator');
  await expect(bindGroup(staffCtx(f.care), { threadId, orgId: f.orgA.orgId })).rejects.toMatchObject({ code: 'group_bot_admin' });
  expect((await threadOf(account.accountId, chat)).org_id).toBeNull();
  expect(await refusals()).toEqual([{ actor_id: f.care.userId, diff: { reason: 'bot_admin', orgId: f.orgA.orgId } }]);
  expect(await kinds(account.accountId, chat)).not.toContain('group_linked');

  // Права сняли (событие участия member), но Telegram на запрос getChatMember ещё отвечает "администратор": отказ, пометка снова стоит.
  await deliverTelegram(account, member(chat, person(), 'member'));
  expect((await threadOf(account.accountId, chat)).settings.botAdmin).toBe(false);
  tg.bot.chatMembers.set(String(chat), 'administrator');
  await expect(bindGroup(staffCtx(f.care), { threadId, orgId: f.orgA.orgId })).rejects.toMatchObject({ code: 'group_bot_admin' });
  expect((await threadOf(account.accountId, chat)).settings.botAdmin).toBe(true);
  expect(await refusals()).toHaveLength(2);

  // Telegram не ответил на getChatMember: привязка не проходит вслепую.
  tg.bot.chatMembers.set(String(chat), 'member');
  await deliverTelegram(account, member(chat, person(), 'member'));
  tg.bot.chatMemberError = new TelegramError('getChatMember', null);
  await expect(bindGroup(staffCtx(f.care), { threadId, orgId: f.orgA.orgId })).rejects.toMatchObject({ code: 'telegram_unavailable' });
  tg.bot.chatMemberError = null;

  // Сохранённая пометка устарела (права сняли без события участия): решает ответ Telegram, пометка снимается.
  await pools.root.query(`update hdh_threads set settings = settings || '{"botAdmin": true}'::jsonb where thread_id = $1`, [threadId]);
  await bindGroup(staffCtx(f.care), { threadId, orgId: f.orgA.orgId });
  expect((await threadOf(account.accountId, chat)).org_id).toBe(f.orgA.orgId);
  expect((await threadOf(account.accountId, chat)).settings.botAdmin).toBe(false);
  expect(await refusals()).toHaveLength(2);
});

test('группа стала супергруппой: диалог переходит на новый идентификатор вместе с привязкой', async () => {
  const { account, chat, threadId } = await boundGroup();
  const to = -(++groupSerial);
  await deliverTelegram(account, groupMessage(chat, person(), undefined, { migrate_to_chat_id: to }));
  const moved = await threadOf(account.accountId, to);
  expect(moved).toMatchObject({ thread_id: threadId, org_id: f.orgA.orgId });
});

test('привязку делают care и admin, первая линия нет (C-I9); бот объявляет организацию, запись в журнале (C-T5)', async () => {
  const account = await telegramAccountRow();
  const chat = -(++groupSerial);
  await deliverTelegram(account, member(chat, person(), 'member'));
  const { thread_id: threadId } = await threadOf(account.accountId, chat);
  await expect(bindGroup(staffCtx(f.l1), { threadId, orgId: f.orgA.orgId })).rejects.toMatchObject({ code: 'forbidden' });
  // Политика базы сама не даёт первой линии изменить привязку.
  const direct = await asActor(pools.app, f.l1.actor, (c) => c.query(`update hdh_threads set org_id = $1 where thread_id = $2`, [f.orgA.orgId, threadId]));
  expect(direct.rowCount).toBe(0);
  await bindGroup(staffCtx(f.care), { threadId, orgId: f.orgA.orgId });
  expect((await threadOf(account.accountId, chat)).org_id).toBe(f.orgA.orgId);
  expect((await pools.root.query(`select action, diff from hdc_audit_log where object_id = $1`, [threadId])).rows).toEqual([{ action: 'channel.group_linked', diff: { from: null, to: f.orgA.orgId } }]);
  expect((await botNotices(account.accountId, chat)).at(-1)?.payload).toMatchObject({ notice: 'group_linked', org: f.orgA.name });
  expect((await channelGroups(staffCtx(f.care))).find((g) => g.threadId === threadId)).toMatchObject({ orgName: f.orgA.name, lang: 'ru' });
  await setGroupLang(staffCtx(f.care), { threadId, lang: 'uz' });
  await unbindGroup(staffCtx(f.adminStaff), { threadId });
  expect((await threadOf(account.accountId, chat)).org_id).toBeNull();
  expect((await botNotices(account.accountId, chat)).at(-1)).toMatchObject({ payload: { notice: 'group_unlinked' } });
});

test('C-T15: сообщение бота при привязке группы предупреждает, что поддержка пишет в группе только от бота, на трёх языках', async () => {
  const { account, chat, threadId } = await boundGroup();
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const linked = tg.bot.sent.filter((s) => s.chatId === String(chat)).at(-1);
  expect(linked?.text).toContain(f.orgA.name);
  expect(linked?.text).toContain('Поддержка Smartup пишет здесь только от этого бота.');
  // Язык бота в группе: узбекский и английский тексты несут то же предупреждение.
  for (const [lang, line] of [
    ['uz', 'Smartup yordam xizmati bu yerda faqat şu bot orqali yozadi.'],
    ['en', 'Smartup support writes here only from this bot.'],
  ] as const) {
    await unbindGroup(staffCtx(f.care), { threadId });
    await setGroupLang(staffCtx(f.care), { threadId, lang });
    await bindGroup(staffCtx(f.care), { threadId, orgId: f.orgA.orgId });
    await dispatchOutbox(OUTBOX, new Date(), box.provider);
    expect(tg.bot.sent.filter((s) => s.chatId === String(chat)).at(-1)?.text).toContain(line);
  }
  expect(account.accountId).toBeTruthy();
});

test('/connect: сотруднику ссылка в личный диалог, другим участникам без ответа', async () => {
  const account = await telegramAccountRow();
  const chat = -(++groupSerial);
  await deliverTelegram(account, member(chat, person(), 'member'));
  const client = person('Клиент');
  await deliverTelegram(account, groupMessage(chat, client, '/connect@hub_test_bot'));
  expect(await kinds(account.accountId, chat)).toEqual(['group_hello']);
  const staff = person('Менеджер');
  await linkTelegramFixture(f.care, staff.id);
  await deliverTelegram(account, groupMessage(chat, staff, '/connect'));
  expect(await kinds(account.accountId, chat)).toEqual(['group_hello', 'group_connect_sent']);
  const dm = await botNotices(account.accountId, staff.id);
  expect(dm.at(-1)?.payload).toMatchObject({ notice: 'group_connect', threadId: (await threadOf(account.accountId, chat)).thread_id });
});

test('SC2: /ticket в ответ на сообщение клиента создаёт обращение от его имени, бот отвечает в цепочке; гость группы не входит в портал', async () => {
  const { account, chat, threadId } = await boundGroup();
  const client = person('Дилшод');
  const manager = person('Менеджер');
  await linkTelegramFixture(f.care, manager.id);
  const original = groupMessage(chat, client, 'Касса не печатает чеки на второй точке');
  // Обычное сообщение группы бот в режиме приватности не получает; если пришло, оно не хранится (C-T7).
  const plain = await deliverTelegram(account, original);
  expect(plain.result).toBe('ignored');
  expect((await pools.root.query(`select raw from hdh_inbound where inbound_id = $1`, [plain.inboundId])).rows[0].raw).toEqual({ update_id: original.update_id });
  const command = replyCommand(chat, manager, '/ticket@hub_test_bot', original);
  expect((await deliverTelegram(account, command)).result).toBe('message');
  // Повтор доставки: второго обращения нет.
  await deliverTelegram(account, command).catch(() => undefined);
  const [ticket, ...rest] = await ticketsOfGroup(threadId);
  expect(rest).toEqual([]);
  expect(ticket).toMatchObject({ org_id: f.orgA.orgId, visibility: 'org', source: 'telegram', description: 'Касса не печатает чеки на второй точке' });
  const membership = (await pools.root.query(`select source, state from hdu_memberships where user_id = $1 and org_id = $2`, [ticket.author_id, f.orgA.orgId])).rows;
  expect(membership).toEqual([{ source: 'channel', state: 'active' }]);
  // Гость группы не получает входа: членство channel не даёт права входа.
  const signIn = (await pools.root.query(`select count(*)::int as n from hdu_memberships where user_id = $1 and source not in ('guest', 'channel')`, [ticket.author_id])).rows[0].n;
  expect(signIn).toBe(0);
  const created = (await botNotices(account.accountId, chat)).find((n) => n.payload.notice === 'group_created');
  expect(created?.payload).toMatchObject({ notice: 'group_created', number: ticket.number, replyTo: String(original.message.message_id) });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = tg.bot.sent.find((s) => s.text.includes(`SUP-${ticket.number}`));
  expect(sent?.replyTo).toBe(original.message.message_id);

  // Ответ клиента на сообщение бота дописывается в обращение (CH-27).
  const reply = groupMessage(chat, client, 'Драйвер обновили, не помогло', { reply_to_message: { message_id: sent?.messageId, from: { id: 1, is_bot: true, first_name: 'hub' }, text: sent?.text } });
  expect((await deliverTelegram(account, reply)).result).toBe('message');
  expect((await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and author_type = 'client'`, [ticket.ticket_id])).rows).toEqual([{ body: 'Драйвер обновили, не помогло' }]);
});

test('упоминание бота создаёт обращение от упомянувшего; сообщение бота и сотрудника обращением не становятся; непривязанная группа отвечает подсказкой', async () => {
  const { account, chat, threadId } = await boundGroup();
  const linked = person('Алишер');
  await linkTelegramFixture(f.aUser, linked.id);
  const text = '@hub_test_bot Не открывается отчёт';
  expect((await deliverTelegram(account, groupMessage(chat, linked, text, { entities: [{ type: 'mention', offset: 0, length: 13 }] }))).result).toBe('message');
  const [ticket] = await ticketsOfGroup(threadId);
  expect(ticket).toMatchObject({ author_id: f.aUser.userId, description: 'Не открывается отчёт' });

  const manager = person('Менеджер');
  await linkTelegramFixture(f.care, manager.id);
  const staffMessage = groupMessage(chat, manager, 'Проверьте драйвер');
  await deliverTelegram(account, replyCommand(chat, linked, '/ticket', staffMessage));
  expect((await botNotices(account.accountId, chat)).at(-1)?.payload.notice).toBe('group_not_client');

  const other = await telegramAccountRow().catch(() => account);
  const loose = -(++groupSerial);
  await deliverTelegram(other, member(loose, person(), 'member'));
  await deliverTelegram(other, groupMessage(loose, linked, '@hub_test_bot помогите', { entities: [{ type: 'mention', offset: 0, length: 13 }] }));
  expect((await botNotices(other.accountId, loose)).at(-1)?.payload.notice).toBe('group_unbound');
});

test('ответ сотрудника уходит в цепочку группы; обращение не из группы и личное обращение в группу не пишутся (C-I7, C-T6); решение пишется в цепочку', async () => {
  const { account, chat, threadId } = await boundGroup();
  const client = person('Дилшод');
  const manager = person('Менеджер');
  await linkTelegramFixture(f.care, manager.id);
  const original = groupMessage(chat, client, 'Не грузится каталог');
  await deliverTelegram(account, replyCommand(chat, manager, '/ticket', original));
  const [ticket] = await ticketsOfGroup(threadId);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const staff = staffCtx(f.l1);
  const view = await getAgentTicket(staff, ticket.number);
  expect(await postStaffMessage(staff, { number: ticket.number, body: 'Проверьте фильтр каталога', internal: false, seenVersion: view!.version, channelThreadId: threadId })).toEqual({ ok: true });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(tg.bot.sent.find((s) => s.text.startsWith('Проверьте фильтр каталога'))?.replyTo).toBe(original.message.message_id);

  // C-I7: обращение организации, созданное в портале, в группу не пишется.
  const outside = f.tickets.aOrg;
  const outsideView = await getAgentTicket(staff, outside.number);
  await expect(postStaffMessage(staff, { number: outside.number, body: 'Не туда', internal: false, seenVersion: outsideView!.version, channelThreadId: threadId })).rejects.toMatchObject({ code: 'channel_unavailable' });
  // C-T6: обращение группы стало личным: группа недоступна в поле ответа.
  await pools.root.query(`update hdt_tickets set visibility = 'private' where ticket_id = $1`, [ticket.ticket_id]);
  const choice = await replyChannelChoice(staff.actor, { ticketId: ticket.ticket_id, authorId: ticket.author_id, lastClientFromChannel: true, visibility: 'private', orgId: ticket.org_id });
  expect(choice.options.find((o) => o.threadId === threadId)).toMatchObject({ available: false, reason: 'ticket_private' });
  await pools.root.query(`update hdt_tickets set visibility = 'org' where ticket_id = $1`, [ticket.ticket_id]);

  await setStatus(staff, { number: ticket.number, to: 'resolved', resolution: 'solved' });
  const status = (await botNotices(account.accountId, chat)).find((n) => n.payload.notice === 'group_status');
  expect(status?.payload).toMatchObject({ notice: 'group_status', number: ticket.number, status: 'resolved', replyTo: String(original.message.message_id) });
});

test('AI-помощник в группе отвечает один раз и без кнопок; ответ клиента в цепочке передаёт обращение сотруднику (19.7.7)', async () => {
  const { account, chat, threadId } = await boundGroup();
  const client = person('Дилшод');
  const manager = person('Менеджер');
  await linkTelegramFixture(f.aUser, client.id);
  await linkTelegramFixture(f.care, manager.id);
  const original = groupMessage(chat, client, 'Отчёт пустой');
  await deliverTelegram(account, replyCommand(chat, manager, '/ticket', original));
  const [ticket] = await ticketsOfGroup(threadId);
  const published = await article(await readerStaff(), { title: 'Отчёт пустой', audience: 'clients', space: 'clients' });
  const first = await postAiMessage(AI, {
    ticketId: ticket.ticket_id,
    payload: { kind: 'answer', introId: 'likely_solution', articleId: published.articleId, articleNumber: published.number, locale: 'ru' },
    mail: { solutionTitle: 'Отчёт пустой', lines: ['Остаток не списывается при проведении', 'Откройте раздел Склад', 'Проведите документ'] },
  });
  const queued = (await botNotices(account.accountId, chat)).filter((n) => n.template === 'channel_reply');
  expect(queued).toHaveLength(1);
  expect(queued[0]?.message_id).toBe(first);
  expect(queued[0]?.payload).toMatchObject({ ai: { group: true } });
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const sent = tg.bot.sent.find((s) => s.text.includes('Отчёт пустой') && s.replyTo === original.message.message_id);
  expect(sent?.text).toContain('Откройте раздел Склад');
  expect(sent?.choiceRows).toBeUndefined();
  // Ответ клиента в цепочке: обращение у сотрудника, второго ответа AI в группе нет.
  await deliverTelegram(account, groupMessage(chat, client, 'Не помогло', { reply_to_message: { message_id: sent?.messageId, from: { id: 1, is_bot: true, first_name: 'hub' }, text: sent?.text } }));
  expect((await pools.root.query(`select ai_state from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0].ai_state).toBe('handed_off');
});

test('второй /ticket на то же сообщение не создаёт обращения: бот называет существующее', async () => {
  const { account, chat, threadId } = await boundGroup();
  const client = person('Дилшод');
  const manager = person('Менеджер');
  await linkTelegramFixture(f.care, manager.id);
  const original = groupMessage(chat, client, 'Не выгружается накладная');
  await deliverTelegram(account, replyCommand(chat, manager, '/ticket', original));
  await deliverTelegram(account, replyCommand(chat, client, '/ticket', original));
  const tickets = await ticketsOfGroup(threadId);
  expect(tickets).toHaveLength(1);
  expect((await botNotices(account.accountId, chat)).at(-1)?.payload).toMatchObject({ notice: 'group_exists', number: tickets[0].number });
});

test('перепривязка группы к другой организации: обращения прежней организации в группу больше не пишутся', async () => {
  const { account, chat, threadId } = await boundGroup();
  const client = person('Дилшод');
  const manager = person('Менеджер');
  await linkTelegramFixture(f.care, manager.id);
  await deliverTelegram(account, replyCommand(chat, manager, '/ticket', groupMessage(chat, client, 'Не грузится каталог')));
  const [ticket] = await ticketsOfGroup(threadId);
  await bindGroup(staffCtx(f.care), { threadId, orgId: f.orgB.orgId });
  expect((await pools.root.query(`select is_active from hdh_ticket_links where thread_id = $1`, [threadId])).rows).toEqual([{ is_active: false }]);
  const staff = staffCtx(f.l1);
  const view = await getAgentTicket(staff, ticket.number);
  await expect(postStaffMessage(staff, { number: ticket.number, body: 'Уже не туда', internal: false, seenVersion: view!.version, channelThreadId: threadId })).rejects.toMatchObject({ code: 'channel_unavailable' });
  // Служебная организация группе не подходит.
  await unbindGroup(staffCtx(f.care), { threadId });
  await expect(bindGroup(staffCtx(f.care), { threadId, orgId: SERVICE_ORG_ID })).rejects.toMatchObject({ code: 'group_unavailable' });
});

test('бота удалили из группы: отвязать можно, привязать нельзя, бот в группу не пишет', async () => {
  const { account, chat, threadId } = await boundGroup();
  await deliverTelegram(account, member(chat, person(), 'kicked'));
  const before = (await botNotices(account.accountId, chat)).length;
  await expect(bindGroup(staffCtx(f.care), { threadId, orgId: f.orgB.orgId })).rejects.toMatchObject({ code: 'group_unavailable' });
  await unbindGroup(staffCtx(f.care), { threadId });
  expect((await threadOf(account.accountId, chat)).org_id).toBeNull();
  expect(await botNotices(account.accountId, chat)).toHaveLength(before);
});

test('автор опознан только по номеру: обращение с пометкой, если он участник организации группы; из чужой организации обращения нет', async () => {
  const { account, chat, threadId } = await boundGroup();
  const byPhone = (u: User, member: { userId: string }) =>
    pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'telegram', $2, 'Клиент', 'phone_match', now(), 'messenger')`, [member.userId, String(u.id)]);
  const own = person('Алишер');
  await byPhone(own, f.aUser);
  const mention = { entities: [{ type: 'mention', offset: 0, length: 13 }] };
  await deliverTelegram(account, groupMessage(chat, own, '@hub_test_bot Не открывается отчёт', mention));
  const [ticket, ...rest] = (await pools.root.query(`select t.author_id, t.sender_unconfirmed from hdh_ticket_links l join hdt_tickets t on t.ticket_id = l.ticket_id where l.thread_id = $1`, [threadId])).rows;
  expect(rest).toEqual([]);
  expect(ticket).toEqual({ author_id: f.aUser.userId, sender_unconfirmed: true });

  const stranger = person('Чужой');
  await byPhone(stranger, f.bUser);
  await deliverTelegram(account, groupMessage(chat, stranger, '@hub_test_bot И у меня', mention));
  expect(await ticketsOfGroup(threadId)).toHaveLength(1);
  expect((await botNotices(account.accountId, chat)).at(-1)?.payload.notice).toBe('group_unconfirmed');
  expect((await pools.root.query(`select count(*)::int as n from hdu_memberships where user_id = $1 and org_id = $2`, [f.bUser.userId, f.orgA.orgId])).rows[0].n).toBe(0);
});

test('А9: блокировка группы при отказе доставки, возврат по новому сообщению и закрытие после удаления бота пишут channel.group_changed', async () => {
  const { account, chat, threadId } = await boundGroup();
  const changes = async () => (await pools.root.query(`select actor_type, object_type, org_id, diff from hdc_audit_log where action = 'channel.group_changed' and object_id = $1 order by created_on, audit_id`, [threadId])).rows;
  // Привязка и событие участия без смены состояния записи о смене состояния не дают.
  expect(await changes()).toEqual([]);

  // Telegram отказал (бота лишили права писать): диалог заблокирован системой.
  tg.bot.failNext(403);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect((await threadOf(account.accountId, chat)).status).toBe('blocked');
  const blocked = { actor_type: 'system', object_type: 'channel_thread', org_id: f.orgA.orgId, diff: { from: 'active', to: 'blocked', reason: 'bot_blocked' } };
  expect(await changes()).toEqual([blocked]);

  // Новое сообщение в группе: канал снова доставляет, диалог действует.
  await deliverTelegram(account, groupMessage(chat, person(), 'Есть кто?'));
  expect((await threadOf(account.accountId, chat)).status).toBe('active');
  const back = { ...blocked, diff: { from: 'blocked', to: 'active', reason: 'inbound_message' } };
  expect(await changes()).toEqual([blocked, back]);

  // Бота удалили: диалог закрыт, связи с обращениями сняты.
  await deliverTelegram(account, member(chat, person(), 'kicked'));
  expect((await threadOf(account.accountId, chat)).status).toBe('closed');
  expect(await changes()).toEqual([blocked, back, { ...blocked, diff: { from: 'active', to: 'closed', reason: 'bot_removed' } }]);
});
