import { expect, test } from 'vitest';
import { channelAccounts, connectTelegram } from '@/modules/hdh/api/accounts';
import { channelGroups, telegramPrivacyState } from '@/modules/hdh/api/groups';
import { checkTelegramPrivacy } from '@/modules/hdh/api/jobs';
import { reconnectTelegramFromConsole } from '@/modules/hdh/api/poll';
import { botText, TelegramError } from '@/modules/hdn/api';
import { opsAlertText } from '@/modules/hdn/api/ops';
import { dispatchOutbox } from '@/modules/hdn/api/outbox';
import { MemoryTelegramBot } from '@/modules/hdn/testing';
import { applyGuestMerges } from '@/modules/hdt/api';
import { ensureOrg, staffCtx, staffWithRole, verifiedClientFixture } from './helpers/auth';
import { CHANNEL_SYSTEM, channelsPerTest, ticketsOfThread, uid } from './helpers/channels';
import { pools } from './helpers/db';
import { linkCodeFor, linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { deliverTelegram, noticeKinds, postTelegram, telegramAccountRow, tgMessage } from './helpers/telegram-channel';

// Веха C1, поток А (план C1, задачи 1-5; решения 1-4): клиентский бот Telegram на общем приёме каналов. Подключение
// кнопкой на экране "Каналы", новый и переходный адрес вебхука, команды привязки через прежний обработчик, гость и
// привязка кодом.

const box = channelsPerTest();
const tg = memoryBotPerTest();
const OUTBOX = { type: 'system', job: 'outbox.dispatch' } as const;
let nextId = 880_000;
const person = () => ({ id: ++nextId, first_name: 'Ali' });

const audit = (accountId: string) =>
  pools.root.query(`select action, diff from hdc_audit_log where object_id = $1 order by created_on`, [accountId]).then((r) => r.rows);

async function client() {
  const orgId = await ensureOrg(uid('Клиент бота'));
  return verifiedClientFixture(`${uid('tg')}@example.uz`, { orgId });
}

test('администратор подключает бота: аккаунт, вебхук на адрес с ключом, меню команд на трёх языках; повтор меняет ключ', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const first = await connectTelegram(admin);
  const hook = tg.bot.webhooks.at(-1);
  expect(hook?.url).toMatch(/\/api\/webhooks\/channels\/[A-Za-z0-9_-]{43}$/);
  expect(hook?.secret).toBe(MemoryTelegramBot.SECRET);
  // Два набора меню (веха C2): личные диалоги и группы, по четыре языка в каждом.
  const privateMenus = tg.bot.commands.filter((c) => c.scope === 'all_private_chats');
  const groupMenus = tg.bot.commands.filter((c) => c.scope === 'all_group_chats');
  expect(privateMenus.map((c) => c.languageCode)).toEqual([null, 'ru', 'uz', 'en']);
  expect(privateMenus[1]?.commands.map((c) => c.command)).toEqual(['new', 'my', 'status', 'lang', 'help', 'unlink', 'login']);
  expect(groupMenus.map((c) => c.languageCode)).toEqual([null, 'ru', 'uz', 'en']);
  expect(groupMenus[1]?.commands.map((c) => c.command)).toEqual(['ticket', 'connect']);
  const row = (await pools.root.query(`select kind, name, secret_ref, config from hdh_accounts where account_id = $1`, [first.accountId])).rows[0];
  expect(row).toEqual({ kind: 'telegram_bot', name: '@hub_test_bot', secret_ref: 'TELEGRAM_BOT_TOKEN', config: { username: 'hub_test_bot', legacyForward: true } });

  const key1 = hook?.url.split('/').at(-1) as string;
  expect((await postTelegram(key1, tgMessage(person(), 'Привет'))).status).toBe(200);
  const second = await connectTelegram(admin);
  expect(second.accountId).toBe(first.accountId);
  const key2 = tg.bot.webhooks.at(-1)?.url.split('/').at(-1) as string;
  expect(key2).not.toBe(key1);
  // Прежний ключ больше не принимает.
  expect((await postTelegram(key1, tgMessage(person(), 'Ещё'))).status).toBe(404);
  expect((await postTelegram(key2, tgMessage(person(), 'Ещё'))).status).toBe(200);
  expect((await audit(first.accountId)).map((a) => a.action)).toEqual(['channel.account_created', 'channel.account_changed']);
  expect((await channelAccounts(admin)).telegram).toEqual({ enabled: true, connected: true });
  // Ботов может быть несколько (решение 0340), но второй основной бот база не примет (hdh_accounts_u2).
  await expect(pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash, is_primary) values ('telegram_bot', 'второй', repeat('a', 64), true)`)).rejects.toThrow(/hdh_accounts_u2/);
});

test('вебхук: чужой секрет даёт 404 и ничего не пишет; повтор update_id пишет одну строку (C-T1, CH-13)', async () => {
  const account = await telegramAccountRow();
  const update = tgMessage(person(), 'Текст');
  expect((await postTelegram(account.key, update, 'x'.repeat(40))).status).toBe(404);
  expect((await pools.root.query(`select count(*)::int as n from hdh_inbound`)).rows[0].n).toBe(0);
  expect((await postTelegram(account.key, update)).status).toBe(200);
  expect((await postTelegram(account.key, update)).status).toBe(200);
  expect((await pools.root.query(`select count(*)::int as n from hdh_inbound where account_id = $1`, [account.accountId])).rows[0].n).toBe(1);
});

test('привязка кодом через общий приём: прежний ответ бота, клавиатура меню, повтор задачи ничего не повторяет (решение 3)', async () => {
  const account = await telegramAccountRow();
  const member = await client();
  const code = await linkCodeFor(member);
  const from = person();
  const { inboundId, result } = await deliverTelegram(account, tgMessage(from, `/start ${code}`));
  expect(result).toBe('command');
  const identity = (await pools.root.query(`select user_id, verified from hdu_contact_identities where kind = 'telegram' and external_id = $1`, [String(from.id)])).rows[0];
  expect(identity).toEqual({ user_id: member.userId, verified: 'linked' });
  const replies = tg.bot.sent.filter((s) => s.chatId === String(from.id));
  expect(replies).toHaveLength(1);
  expect(replies[0]?.choices?.map((c) => c.data)).toEqual(['login', 'lang', 'unlink']);
  expect(await noticeKinds(account.accountId, from.id)).toEqual(['menu']);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  const menu = tg.bot.sent.at(-1);
  expect(menu?.keyboardPersistent).toBe(true);
  expect(menu?.keyboard?.[0]).toEqual(['Новое обращение', 'Мои обращения']);
  // Повтор задачи: строка уже разобрана, второй ответ "код недействителен" не уходит.
  const before = tg.bot.sent.length;
  const { processInbound } = await import('@/modules/hdh/api/jobs');
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('command');
  expect(tg.bot.sent.length).toBe(before);
});

test('привязка кодом завершает шаг первого входа; пройденный шаг не трогает, перехват не завершает (FR-ID-07, решение 0266)', async () => {
  const account = await telegramAccountRow();
  const onboarded = (userId: string) =>
    pools.root.query(`select "onboardedAt" as at from auth."user" where id = $1`, [userId]).then((r) => r.rows[0].at as Date | null);

  const fresh = await client();
  await pools.root.query(`update auth."user" set "onboardedAt" = null where id = $1`, [fresh.userId]);
  await deliverTelegram(account, tgMessage(person(), `/start ${await linkCodeFor(fresh)}`));
  expect(await onboarded(fresh.userId)).toBeInstanceOf(Date);

  const done = await client();
  const earlier = new Date('2026-11-01T00:00:00.000Z');
  await pools.root.query(`update auth."user" set "onboardedAt" = $2 where id = $1`, [done.userId, earlier]);
  await deliverTelegram(account, tgMessage(person(), `/start ${await linkCodeFor(done)}`));
  expect(await onboarded(done.userId)).toEqual(earlier);

  const owner = await client();
  const other = await client();
  const from = person();
  await linkTelegramFixture(owner, from.id);
  await pools.root.query(`update auth."user" set "onboardedAt" = null where id = $1`, [other.userId]);
  await deliverTelegram(account, tgMessage(from, `/start ${await linkCodeFor(other)}`));
  expect(await onboarded(other.userId)).toBeNull();
});

test('гость, затем привязка кодом: строка Telegram переходит к пользователю, обращения гостя переходят задачей слияния (решение 4)', async () => {
  const account = await telegramAccountRow();
  const from = person();
  expect((await deliverTelegram(account, tgMessage(from, 'Не печатается чек'))).result).toBe('message');
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const guestId = ticket.author_id as string;
  // Гость получил номер и приглашение привязаться с кнопкой номера.
  expect(await noticeKinds(account.accountId, from.id)).toEqual(['created_guest', 'link_prompt', 'phone_prompt']);

  const member = await client();
  const code = await linkCodeFor(member);
  expect((await deliverTelegram(account, tgMessage(from, `/start ${code}`))).result).toBe('command');
  expect((await pools.root.query(`select user_id, verified from hdu_contact_identities where kind = 'telegram' and external_id = $1`, [String(from.id)])).rows).toEqual([
    { user_id: member.userId, verified: 'linked' },
  ]);
  expect((await pools.root.query(`select guest_user_id, user_id from hdu_guest_merges`)).rows).toEqual([{ guest_user_id: guestId, user_id: member.userId }]);
  expect((await pools.root.query(`select action from hdc_audit_log where action = 'telegram.guest_linked' and object_id = $1`, [member.userId])).rowCount).toBe(1);
  await applyGuestMerges(CHANNEL_SYSTEM);
  const moved = (await pools.root.query(`select author_id, sender_unconfirmed from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0];
  expect(moved).toEqual({ author_id: member.userId, sender_unconfirmed: true });
});

test('аккаунт, привязанный к другому человеку, не перехватывается (C-T3)', async () => {
  const account = await telegramAccountRow();
  const owner = await client();
  const other = await client();
  const from = person();
  await linkTelegramFixture(owner, from.id);
  const code = await linkCodeFor(other);
  await deliverTelegram(account, tgMessage(from, `/start ${code}`));
  expect(tg.bot.sent.at(-1)?.text).toBe(botText('ru', 'alreadyLinked'));
  expect((await pools.root.query(`select user_id from hdu_contact_identities where kind = 'telegram' and external_id = $1`, [String(from.id)])).rows).toEqual([{ user_id: owner.userId }]);
});

test('/start без кода: гостю приглашение привязаться, привязанному меню; кнопка меню работает командой; язык гостя из Telegram', async () => {
  const account = await telegramAccountRow();
  const guest = { id: ++nextId, first_name: 'Guest', language_code: 'en' };
  expect((await deliverTelegram(account, tgMessage(guest, '/start'))).result).toBe('command');
  expect(await noticeKinds(account.accountId, guest.id)).toEqual(['link_prompt', 'phone_prompt']);
  await dispatchOutbox(OUTBOX, new Date(), box.provider);
  expect(tg.bot.sent.at(-1)?.keyboard).toEqual([[{ text: 'Share phone number', requestContact: true }]]);

  const member = await client();
  const from = person();
  await linkTelegramFixture(member, from.id);
  await deliverTelegram(account, tgMessage(from, '/start'));
  await deliverTelegram(account, tgMessage(from, 'Мои обращения'));
  await deliverTelegram(account, tgMessage(from, '/help'));
  await deliverTelegram(account, tgMessage(from, '/unknown'));
  expect(await noticeKinds(account.accountId, from.id)).toEqual(['menu', 'my', 'help', 'help']);
  // Ни одно из этих сообщений не создало обращения.
  expect(await ticketsOfThread(account.accountId, String(from.id))).toEqual([]);
});

test('проверка на настоящем боте с портала на этой машине: адрес не https, бот подключается без вебхука, обновления забирает опрос', async () => {
  tg.bot.refuseHttpWebhook = true;
  const admin = staffCtx(await staffWithRole('admin'));
  const before = tg.bot.webhooks.length;
  const saved = await connectTelegram(admin);
  expect(tg.bot.webhooks.length).toBe(before);
  expect((await pools.root.query(`select kind from hdh_accounts where account_id = $1`, [saved.accountId])).rows).toEqual([{ kind: 'telegram_bot' }]);
  expect(tg.bot.commands.length).toBeGreaterThan(0);
});

// Веха CA, поток Б, задача Б2 (CH-55; решение 0296, ответ 6; решение 0310, ответ 3; план CA, решение 9): режим
// приватности бота в группах. Подключение и команда консоли отказывают при выключенном режиме, отказ пишется в журнал
// аудита; ежедневная проверка шлёт сигнал telegram_privacy один раз в сутки и ставит пометку на экране каналов.

test('CA-S3: подключение бота с выключенным режимом приватности отказано с записью аудита, вебхук не ставится, токен в журнале не появляется', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  tg.bot.canReadAllGroupMessages = true;
  await expect(connectTelegram(admin)).rejects.toMatchObject({ code: 'telegram_privacy_off' });
  expect(tg.bot.webhooks).toEqual([]);
  expect((await pools.root.query(`select count(*)::int as n from hdh_accounts where kind = 'telegram_bot'`)).rows[0].n).toBe(0);
  const refused = (await pools.root.query(`select action, object_type, actor_id, diff from hdc_audit_log where action = 'channel.connect_refused'`)).rows;
  expect(refused).toEqual([{ action: 'channel.connect_refused', object_type: 'channel_account', actor_id: admin.actor.userId, diff: { kind: 'telegram_bot', reason: 'privacy_off', name: '@hub_test_bot' } }]);
  expect(JSON.stringify(refused)).not.toContain(MemoryTelegramBot.SECRET);
  // Режим включили у BotFather: подключение проходит.
  tg.bot.canReadAllGroupMessages = false;
  const saved = await connectTelegram(admin);
  expect((await pools.root.query(`select kind from hdh_accounts where account_id = $1`, [saved.accountId])).rows).toEqual([{ kind: 'telegram_bot' }]);
  // Переподключение (новый ключ вебхука) тоже проверяет режим.
  tg.bot.canReadAllGroupMessages = true;
  await expect(connectTelegram(admin)).rejects.toMatchObject({ code: 'telegram_privacy_off' });
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'channel.connect_refused'`)).rows[0].n).toBe(2);
});

test('CA-S3: команда hub telegram:connect с выключенным режимом приватности отказывает, ключ вебхука прежний, отказ в журнале', async () => {
  const account = await telegramAccountRow();
  const before = (await pools.root.query(`select webhook_key_hash from hdh_accounts where account_id = $1`, [account.accountId])).rows[0].webhook_key_hash;
  tg.bot.canReadAllGroupMessages = true;
  expect(await reconnectTelegramFromConsole('https://hub.example.uz')).toBe('privacy_off');
  expect(tg.bot.webhooks).toEqual([]);
  expect((await pools.root.query(`select webhook_key_hash from hdh_accounts where account_id = $1`, [account.accountId])).rows[0].webhook_key_hash).toBe(before);
  expect((await pools.root.query(`select actor_type, object_id, diff from hdc_audit_log where action = 'channel.connect_refused'`)).rows).toEqual([
    { actor_type: 'system', object_id: account.accountId, diff: { kind: 'telegram_bot', reason: 'privacy_off', name: '@hub_test_bot' } },
  ]);
  tg.bot.canReadAllGroupMessages = false;
  expect(await reconnectTelegramFromConsole('https://hub.example.uz')).toBe('connected');
});

test('ежедневная проверка: режим приватности выключен и бот администратор группы - один сигнал в сутки, пометка; исправили - пометка снята', async () => {
  await pools.root.query(`insert into hdc_settings (code, value) values ('notify.oncall_emails', '["duty@smartup24.com"]') on conflict (code) do update set value = excluded.value`);
  const alerts = () => box.provider.sent.filter((m) => m.idempotencyKey.startsWith('ops-telegram_privacy'));
  const account = await telegramAccountRow();
  const groupThread = async (chat: number) =>
    (await pools.root.query(`insert into hdh_threads (account_id, external_id, kind, settings) values ($1, $2, 'group', '{"title": "Клиент + Smartup"}') returning thread_id`, [account.accountId, String(chat)])).rows[0].thread_id as string;
  const calm = await groupThread(-9_100_001);
  const loud = await groupThread(-9_100_002);
  const now = new Date();
  const admin = staffCtx(await staffWithRole('admin'));

  // Всё в порядке: сигнала нет, пометок нет.
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, now)).toMatchObject({ status: 'ok', privacyOff: false, adminGroups: 0 });
  expect(alerts()).toEqual([]);

  tg.bot.canReadAllGroupMessages = true;
  tg.bot.chatMembers.set('-9100002', 'administrator');
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, now)).toMatchObject({ status: 'alerted', privacyOff: true, adminGroups: 1 });
  expect(alerts()).toHaveLength(1);
  expect(alerts()[0]!.message.text).toContain(opsAlertText({ code: 'telegram_privacy', count: 2 }));
  // Повтор в те же сутки (повтор задачи): второго сигнала нет.
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, new Date(now.getTime() + 3_600_000))).toMatchObject({ status: 'quiet' });
  expect(alerts()).toHaveLength(1);
  // Пометка на экране каналов: режим приватности у бота и права администратора у группы.
  const state = await telegramPrivacyState(admin);
  expect(state).toMatchObject({ privacyOff: true, adminGroups: 1 });
  expect(state.checkedOn).not.toBeNull();
  const groups = await channelGroups(admin);
  expect(groups.find((g) => g.threadId === loud)?.botAdmin).toBe(true);
  expect(groups.find((g) => g.threadId === calm)?.botAdmin).toBe(false);
  // Приём сообщений из групп не останавливается (решение 0310, ответ 3): группа активна.
  expect((await pools.root.query(`select status from hdh_threads where thread_id = $1`, [loud])).rows[0].status).toBe('active');

  // Через сутки нарушение ещё есть: новый сигнал.
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, new Date(now.getTime() + 25 * 3_600_000))).toMatchObject({ status: 'alerted' });
  expect(alerts()).toHaveLength(2);

  // Исправили у BotFather и в группе: пометки сняты, сигнала нет.
  tg.bot.canReadAllGroupMessages = false;
  tg.bot.chatMembers.set('-9100002', 'member');
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, new Date(now.getTime() + 49 * 3_600_000))).toMatchObject({ status: 'ok', privacyOff: false, adminGroups: 0 });
  expect(await telegramPrivacyState(admin)).toMatchObject({ privacyOff: false, adminGroups: 0 });
  expect((await channelGroups(admin)).find((g) => g.threadId === loud)?.botAdmin).toBe(false);
  expect(alerts()).toHaveLength(2);
});

test('ежедневная проверка укладывается в срок задачи: после предела времени группы не опрашиваются, пометки прежние, итог частичный', async () => {
  const account = await telegramAccountRow();
  const groupThread = async (chat: number, botAdmin: boolean) =>
    (await pools.root.query(`insert into hdh_threads (account_id, external_id, kind, settings) values ($1, $2, 'group', $3) returning thread_id`, [account.accountId, String(chat), JSON.stringify({ title: 'Клиент + Smartup', botAdmin })])).rows[0].thread_id as string;
  const stale = await groupThread(-9_200_001, true);
  await groupThread(-9_200_002, false);
  const botAdminOf = async (threadId: string) => (await pools.root.query(`select settings from hdh_threads where thread_id = $1`, [threadId])).rows[0].settings.botAdmin;
  // Предел исчерпан до первой группы: Telegram о группах не спрашивают, пометки прежние, проверка записана.
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, new Date(), 0)).toMatchObject({ adminGroups: 1, unchecked: 2 });
  expect(await botAdminOf(stale)).toBe(true);
  expect((await pools.root.query(`select config from hdh_accounts where account_id = $1`, [account.accountId])).rows[0].config).toHaveProperty('privacyCheckedOn');
  // Обычный проход опрашивает все группы: устаревшая пометка снята.
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, new Date())).toMatchObject({ status: 'ok', adminGroups: 0, unchecked: 0 });
  expect(await botAdminOf(stale)).toBe(false);
});

test('ежедневная проверка: Telegram не ответил - проверка не падает и пометок не меняет; бот выключен - проверки нет', async () => {
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, new Date())).toMatchObject({ status: 'skipped' });
  const account = await telegramAccountRow();
  tg.bot.getMeError = new TelegramError('getMe', null);
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, new Date())).toMatchObject({ status: 'unavailable' });
  tg.bot.getMeError = null;
  await pools.root.query(`update hdh_accounts set status = 'disabled' where account_id = $1`, [account.accountId]);
  expect(await checkTelegramPrivacy(CHANNEL_SYSTEM, new Date())).toMatchObject({ status: 'skipped' });
});
