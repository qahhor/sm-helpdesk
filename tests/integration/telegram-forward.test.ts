import { beforeEach, expect, test } from 'vitest';
import { dispatchOutbox } from '@/modules/hdn/api/outbox';
import { startStaffTelegramLink, unlinkStaffTelegram } from '@/modules/hdu/api/forward';
import { getOwnPhone, removeOwnPhone, setMemberPhone } from '@/modules/hdu/api/phones';
import { unlinkTelegram } from '@/modules/hdu/api/telegram';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest, ticketsOfThread } from './helpers/channels';
import { pools } from './helpers/db';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { botNotices, deliverTelegram, noticeKinds, telegramAccountRow, tgButton, tgMessage } from './helpers/telegram-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C1, поток В (план C1, задачи 10-12; решения 5, 11, 12; ответы владельца 0262): номер телефона и опознание по
// нему, номер в профиле и в карточке пользователя, пересылка сообщения клиента сотрудником.

const box = channelsPerTest();
const tg = memoryBotPerTest();
let f: Fixture;
let nextId = 660_000;
beforeEach(async () => {
  f = await seedTwoOrgs();
});

const lastNotice = async (accountId: string, chat: number) => (await botNotices(accountId, chat)).filter((n) => n.template === 'channel_notice').at(-1)?.payload as Record<string, unknown>;
const identityOf = (externalId: number) =>
  pools.root.query(`select user_id, verified from hdu_contact_identities where kind = 'telegram' and external_id = $1`, [String(externalId)]).then((r) => r.rows[0]);
const contact = (from: { id: number }, phone: string, userId = from.id) => tgMessage(from, undefined, { contact: { phone_number: phone, user_id: userId } });

test('номер в карточке пользователя: care и admin записывают, первая линия нет, занятый номер не принимается', async () => {
  await setMemberPhone(staffCtx(f.care), { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: '+998 (90) 111-22-33' });
  expect((await pools.root.query(`select external_id, verified, source from hdu_contact_identities where user_id = $1 and kind = 'phone'`, [f.aUser.userId])).rows).toEqual([
    { external_id: '+998901112233', verified: 'none', source: 'staff' },
  ]);
  await expect(setMemberPhone(staffCtx(f.l1), { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: '+998901112233' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setMemberPhone(staffCtx(f.care), { orgId: f.orgB.orgId, userId: f.bUser.userId, phone: '998901112233' })).rejects.toMatchObject({ code: 'phone_taken' });
  await expect(setMemberPhone(staffCtx(f.care), { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: '12' })).rejects.toMatchObject({ code: 'phone_invalid' });
  expect((await pools.root.query(`select diff from hdc_audit_log where action = 'member.phone_changed' and object_id = $1`, [f.aUser.userId])).rows[0].diff).toEqual({ by: f.care.userId, source: 'staff', set: true });
  // Номера в журнале нет.
  expect(JSON.stringify((await pools.root.query(`select diff from hdc_audit_log where action = 'member.phone_changed'`)).rows)).not.toContain('998901112233');
});

test('неопознанный делится своим номером: совпадение даёт phone_match, обращение в организации с пометкой и личной видимостью (CH-15)', async () => {
  await setMemberPhone(staffCtx(f.care), { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: '+998901112233' });
  const account = await telegramAccountRow();
  const from = { id: ++nextId };
  // Чужой контакт номера не даёт (C-T4).
  await deliverTelegram(account, contact(from, '+998901112233', 12345));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'phone_not_own' });
  expect(await identityOf(from.id)).toBeUndefined();
  await deliverTelegram(account, contact(from, '+998 90 111 22 33'));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'phone_matched' });
  expect(await identityOf(from.id)).toEqual({ user_id: f.aUser.userId, verified: 'phone_match' });
  await deliverTelegram(account, tgMessage(from, 'Не печатается чек'));
  const anchor = (await lastNotice(account.accountId, from.id)).anchor as string;
  await deliverTelegram(account, tgButton(from, `i:minor:${anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  expect(ticket).toMatchObject({ org_id: f.orgA.orgId, author_id: f.aUser.userId, visibility: 'private', sender_unconfirmed: true });
  // Мои обращения: только свои, обращения организации не видны (C-I3).
  await deliverTelegram(account, tgMessage(from, '/my'));
  const my = (await lastNotice(account.accountId, from.id)).tickets as { number: number }[];
  // Обращения пользователя из портала (заготовка) опознанному по номеру не показываются (C-T4, проверка C1, В7).
  expect(my.map((t) => t.number)).toEqual([ticket.number]);
  await deliverTelegram(account, tgMessage(from, `/status SUP-${f.tickets.aOrg.number}`));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'not_found' });
});

test('у пользователя уже есть другой Telegram: второй аккаунт по номеру не опознаётся (проверка C1, В1)', async () => {
  await setMemberPhone(staffCtx(f.care), { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: '+998901112244' });
  await linkTelegramFixture(f.aUser, ++nextId);
  const account = await telegramAccountRow();
  const from = { id: ++nextId };
  await deliverTelegram(account, contact(from, '+998901112244'));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'phone_unknown' });
});

test('номера нет в портале: отправитель остаётся гостем, клавиатура номера снимается', async () => {
  const account = await telegramAccountRow();
  const from = { id: ++nextId };
  await deliverTelegram(account, tgMessage(from, 'Здравствуйте'));
  await deliverTelegram(account, contact(from, '+998909999999'));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'phone_unknown' });
  expect((await identityOf(from.id)).verified).toBe('none');
});

test('привязанный делится номером: номер сохранён из Telegram, виден в профиле; отвязка Telegram удаляет номер (19.17)', async () => {
  const account = await telegramAccountRow();
  const from = { id: ++nextId };
  await linkTelegramFixture(f.aUser, from.id);
  await deliverTelegram(account, contact(from, '+998905554433'));
  expect(await lastNotice(account.accountId, from.id)).toMatchObject({ notice: 'phone_saved' });
  const ctx = await clientCtx(f.aUser);
  expect(await getOwnPhone(ctx)).toEqual({ phone: '+998905554433', fromMessenger: true });
  await unlinkTelegram(ctx);
  expect(await getOwnPhone(ctx)).toBeNull();
  // Номер, записанный поддержкой, клиент удаляет сам.
  await setMemberPhone(staffCtx(f.care), { orgId: f.orgA.orgId, userId: f.aUser.userId, phone: '+998901000000' });
  expect(await removeOwnPhone(ctx)).toBe(true);
  expect(await getOwnPhone(ctx)).toBeNull();
});

async function staffLinked() {
  const account = await telegramAccountRow();
  const staff = { id: ++nextId, first_name: 'Менеджер' };
  await linkTelegramFixture(f.care, staff.id);
  return { account, staff };
}

async function pendingForward(guest: boolean) {
  const { account, staff } = await staffLinked();
  const id = ++nextId;
  if (!guest) await linkTelegramFixture(f.aUser, id);
  const text = 'Пересланный отчёт по кассе';
  await deliverTelegram(account, tgMessage(staff, text, { forward_origin: { type: 'user', date: 1, sender_user: { id, is_bot: false, first_name: 'Алишер' } } }));
  const pending = await lastNotice(account.accountId, staff.id);
  expect(pending).toMatchObject({ notice: guest ? 'forward_search' : 'forward_choose', guest: true });
  return { account, staff, text, button: tgButton(staff, `f:${guest ? 'g' : '0'}:${pending.anchor as string}`) };
}

async function changeStaff(staff: { id: number }, mode: string) {
  if (mode === 'unlinked' || mode === 'relinked') await unlinkStaffTelegram(staffCtx(f.care), 'ru');
  if (mode === 'relinked') await linkTelegramFixture(await staffWithRole('care'), staff.id);
  if (mode === 'passive') await pools.root.query("update hdu_staff set state = 'passive' where user_id = $1", [f.care.userId]);
  if (mode === 'role') await pools.root.query("update hdu_staff set role = 'agent_l2' where user_id = $1", [f.care.userId]);
}

for (const notice of ['forward_created', 'forward_created_guest']) {
  test.each(['ok', 'unlinked', 'relinked', 'passive', 'role', 'legacy'])(`SRCH1-final: подтверждение ${notice} только исходному сотруднику (%s)`, async (mode) => {
    const { account, staff, button } = await pendingForward(notice === 'forward_created_guest');
    const dispatch = () => dispatchOutbox({ type: 'system', job: 'outbox.dispatch' }, new Date(), box.provider);
    await dispatch();
    await deliverTelegram(account, button);
    const created = await lastNotice(account.accountId, staff.id);
    expect(created).toMatchObject({ notice });
    await changeStaff(staff, mode);
    if (mode === 'legacy') await pools.root.query("update hdn_outbox set payload = payload - 'recipient' where payload->>'notice' = $1", [notice]);
    const before = tg.bot.sent.length;
    await dispatch();
    const rows = (await botNotices(account.accountId, staff.id)).filter(row => row.payload.notice === notice);
    expect(rows.map(row => row.status)).toEqual([mode === 'ok' ? 'sent' : 'skipped']);
    const sent = tg.bot.sent.slice(before).filter(message => message.chatId === String(staff.id));
    expect(sent).toHaveLength(mode === 'ok' ? 1 : 0);
    if (mode === 'ok') expect(sent[0]?.text).toContain(`SUP-${created.number}`);
  });
}

for (const step of ['поиск', 'клиент', 'гость']) {
  test.each(['relinked', 'role', 'legacy'])(`SRCH1-final: прежняя пересылка недоступна, шаг ${step} (%s)`, async (mode) => {
    const { account, staff, text, button } = await pendingForward(step !== 'клиент');
    await changeStaff(staff, mode);
    if (mode === 'legacy') await pools.root.query("update hdh_threads set settings = settings #- '{forward,recipient}' where account_id = $1", [account.accountId]);
    const search = step === 'поиск';
    await deliverTelegram(account, search ? tgMessage(staff, 'Алиш') : button);
    expect(await lastNotice(account.accountId, staff.id)).toMatchObject({ notice: search ? 'staff_help' : 'forward_expired' });
    expect((await pools.root.query('select ticket_id from hdt_tickets where description = $1', [text])).rows).toEqual([]);
  });
}

test.each(['ok', 'unlinked', 'role', 'legacy'])('SRCH1-R7 выбор клиента доступен только исходному сотруднику (%s)', async (mode) => {
  const { account, staff } = await staffLinked();
  const id = ++nextId;
  await linkTelegramFixture(f.aUser, id);
  await deliverTelegram(account, tgMessage(staff, 'Не грузится отчёт', { forward_origin: { type: 'user', date: 1, sender_user: { id, is_bot: false, first_name: 'Алишер' } } }));
  expect(await lastNotice(account.accountId, staff.id)).toMatchObject({ notice: 'forward_choose', options: [expect.objectContaining({ org: f.orgA.name })] });
  if (mode === 'unlinked') await unlinkStaffTelegram(staffCtx(f.care), 'ru');
  if (mode === 'role') await pools.root.query("update hdu_staff set role = 'agent_l2' where user_id = $1", [f.care.userId]);
  if (mode === 'legacy') await pools.root.query("update hdn_outbox set payload = payload - 'recipient' where payload->>'notice' = 'forward_choose'");
  const before = tg.bot.sent.length;
  await dispatchOutbox({ type: 'system', job: 'outbox.dispatch' }, new Date(), box.provider);
  const result = await pools.root.query("select status from hdn_outbox where payload->>'notice' = 'forward_choose'");
  expect(result.rows).toEqual([{ status: mode === 'ok' ? 'sent' : 'skipped' }]);
  expect(tg.bot.sent.slice(before)).toHaveLength(mode === 'ok' ? 1 : 0);
});

test('пересылка от привязанного клиента: бот предлагает его организацию, обращение от его имени с каналом поступления telegram (CH-29)', async () => {
  const { account, staff } = await staffLinked();
  const clientTg = ++nextId;
  await linkTelegramFixture(f.aUser, clientTg);
  const fwd = tgMessage(staff, 'Не грузится отчёт по продажам', { forward_origin: { type: 'user', date: 1, sender_user: { id: clientTg, is_bot: false, first_name: 'Алишер' } } });
  expect((await deliverTelegram(account, fwd)).result).toBe('awaiting_choice');
  const choose = await lastNotice(account.accountId, staff.id);
  expect(choose).toMatchObject({ notice: 'forward_choose', guest: true });
  expect((choose.options as { org: string }[])[0]?.org).toBe(f.orgA.name);
  await deliverTelegram(account, tgButton(staff, `f:0:${choose.anchor as string}`));
  const created = await lastNotice(account.accountId, staff.id);
  expect(created).toMatchObject({ notice: 'forward_created' });
  const row = (await pools.root.query(`select org_id, author_id, source, description from hdt_tickets where number = $1`, [created.number])).rows[0];
  expect(row).toEqual({ org_id: f.orgA.orgId, author_id: f.aUser.userId, source: 'staff', description: 'Не грузится отчёт по продажам' });
  // Обращение не связано с диалогом сотрудника: ответы по нему не уйдут в его Telegram.
  expect(await ticketsOfThread(account.accountId, String(staff.id))).toEqual([]);
  // Вторая кнопка того же выбора: устарела.
  await deliverTelegram(account, tgButton(staff, `f:0:${choose.anchor as string}`));
  expect(await lastNotice(account.accountId, staff.id)).toMatchObject({ notice: 'forward_expired' });
});

test('кнопка прежнего списка после нового поиска не создаёт обращение не тому клиенту (проверка C1, К1)', async () => {
  const { account, staff } = await staffLinked();
  const clientTg = ++nextId;
  await linkTelegramFixture(f.aUser, clientTg);
  await deliverTelegram(account, tgMessage(staff, 'Отчёт', { forward_origin: { type: 'user', date: 1, sender_user: { id: clientTg, is_bot: false, first_name: 'Алишер' } } }));
  const first = await lastNotice(account.accountId, staff.id);
  await deliverTelegram(account, tgMessage(staff, f.orgB.name.slice(0, 5)));
  const second = await lastNotice(account.accountId, staff.id);
  expect(second.anchor).not.toBe(first.anchor);
  await deliverTelegram(account, tgButton(staff, `f:0:${first.anchor as string}`));
  expect(await lastNotice(account.accountId, staff.id)).toMatchObject({ notice: 'forward_expired' });
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets where description = 'Отчёт'`)).rows[0].n).toBe(0);
});

test('пересылка со скрытым автором: поиск по части имени, выбор из найденных; "Не нашёл" недоступен', async () => {
  const { account, staff } = await staffLinked();
  await deliverTelegram(account, tgMessage(staff, 'Вопрос по кассе', { forward_origin: { type: 'hidden_user', date: 1, sender_user_name: 'Скрытый' } }));
  expect(await lastNotice(account.accountId, staff.id)).toMatchObject({ notice: 'forward_search', guest: false, name: 'Скрытый' });
  await deliverTelegram(account, tgMessage(staff, 'Алиш'));
  const choose = await lastNotice(account.accountId, staff.id);
  expect(choose).toMatchObject({ notice: 'forward_choose', guest: false });
  const index = (choose.options as { person: string }[]).findIndex((o) => o.person === f.aUser.name);
  expect(index).toBeGreaterThanOrEqual(0);
  await deliverTelegram(account, tgButton(staff, `f:${index}:${choose.anchor as string}`));
  expect(await lastNotice(account.accountId, staff.id)).toMatchObject({ notice: 'forward_created', person: f.aUser.name });
});

test('"Не нашёл": обращение в "Неопознанных" от гостя с именем из Telegram (ответ владельца 0262, пункт 3)', async () => {
  const { account, staff } = await staffLinked();
  const unknown = ++nextId;
  await deliverTelegram(account, tgMessage(staff, 'Помогите с выгрузкой', { forward_origin: { type: 'user', date: 1, sender_user: { id: unknown, is_bot: false, first_name: 'Незнакомец' } } }));
  const search = await lastNotice(account.accountId, staff.id);
  expect(search).toMatchObject({ notice: 'forward_search', guest: true });
  await deliverTelegram(account, tgButton(staff, `f:g:${search.anchor as string}`));
  const created = await lastNotice(account.accountId, staff.id);
  expect(created).toMatchObject({ notice: 'forward_created_guest' });
  const row = (await pools.root.query(`select t.source, t.visibility, u.name from hdt_tickets t join auth."user" u on u.id = t.author_id where t.number = $1`, [created.number])).rows[0];
  expect(row).toEqual({ source: 'staff', visibility: 'private', name: 'Незнакомец' });
  expect((await identityOf(unknown)).verified).toBe('none');
});

test('сотрудник привязывает Telegram кодом из учётной записи: подсказка о пересылке вместо меню клиента', async () => {
  const account = await telegramAccountRow();
  const result = await startStaffTelegramLink(staffCtx(f.l1));
  expect(result).toHaveProperty('url');
  const code = new URL((result as { url: string }).url).searchParams.get('start') as string;
  const staff = { id: ++nextId };
  expect((await deliverTelegram(account, tgMessage(staff, `/start ${code}`))).result).toBe('command');
  expect(await identityOf(staff.id)).toEqual({ user_id: f.l1.userId, verified: 'linked' });
  expect(await noticeKinds(account.accountId, staff.id)).toEqual(['staff_help']);
  // Обычный текст сотрудника не создаёт обращения: подсказка о пересылке.
  await deliverTelegram(account, tgMessage(staff, 'Привет'));
  expect((await noticeKinds(account.accountId, staff.id)).at(-1)).toBe('staff_help');
  expect(tg.bot.sent.length).toBeGreaterThan(0);
});
