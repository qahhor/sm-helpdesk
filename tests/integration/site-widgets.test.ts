import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { visitorHandoff, visitorMessage, visitorWidget, startVisitorSession } from '@/modules/hdh/api/visitor';
import { channelProfiles, saveChannelProfile, saveWidgetOrigins, siteWidgetOrigins, siteWidgets } from '@/modules/hdh/api/widgets';
import { createSiteChatAccountTx } from '@/modules/hdh/core/accounts';
import { visitorIpHash } from '@/modules/hdh/core/visitor';
import { widgetOrigin } from '@/modules/hdh/core/widgets';
import { refreshEmbedOrigins, siteWidgetAncestors } from '@/security/embed-frame';
import { helpSiteChoices } from '@/modules/hdk/api/help-sites';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { saveHelpSite, saveSpace } from '@/modules/hdk/api/spaces';
import { staffCtx } from './helpers/auth';
import { article, docWith, readerStaff } from './helpers/kb-reader';
import { channelsPerTest, ticketsOfThread } from './helpers/channels';
import { pools } from './helpers/db';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { botNotices, deliverTelegram, telegramAccountRow, tgButton, tgMessage } from './helpers/telegram-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План EXT1-3 (решения 0341, 0342): виджеты сайтов и профиль канала. Цена ошибки: чужой сайт встроил чат, один сайт
// у двух виджетов, обращение отдела продаж ушло не в свою очередь, AI ответил там, где его выключили.

const box = channelsPerTest();
memoryBotPerTest();
let f: Fixture;
let stub: StubAiClient;
let nextTg = 770_000;

beforeEach(async () => {
  f = await seedTwoOrgs();
  stub = new StubAiClient();
  setAiClientForTests(stub);
  await pools.root.query(`delete from hdh_accounts where kind = 'webchat_site'`);
  await pools.root.query(`delete from hdc_settings where code like 'kb.%' or code like 'ai.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb), ('ai.enabled', 'true'::jsonb)`);
});
afterEach(() => setAiClientForTests());

const admin = () => staffCtx(f.adminStaff);
const guard = () => {
  const key = randomUUID();
  return { ip: null, ipHash: visitorIpHash(key), rateKey: `visitor-session:test:${key}` };
};
const keyOf = async (accountId: string) => (await pools.root.query(`select embed_key from hdh_accounts where account_id = $1`, [accountId])).rows[0].embed_key as string;
const audit = (action: string, objectId: string) =>
  pools.root.query(`select diff from hdc_audit_log where action = $1 and object_id = $2 order by created_on`, [action, objectId]).then((r) => r.rows.map((row) => row.diff));

async function twoWidgets() {
  const support = (await createSiteChatAccountTx(f.adminStaff.actor, 'Сайт Smartup')) as { accountId: string };
  const sales = (await createSiteChatAccountTx(f.adminStaff.actor, 'Сайт продаж')) as { accountId: string };
  return { support, sales };
}

test('адрес сайта приводится к началу адреса; путь, учётные данные и http внешнего сайта отклоняются', () => {
  expect(widgetOrigin('https://Smartup.UZ/', false)).toBe('https://smartup.uz');
  expect(widgetOrigin('https://shop.smartup.uz:8443', false)).toBe('https://shop.smartup.uz:8443');
  expect(widgetOrigin('https://smartup.uz/ru/contacts', false)).toBeNull();
  expect(widgetOrigin('https://user:pw@smartup.uz', false)).toBeNull();
  expect(widgetOrigin('http://smartup.uz', false)).toBeNull();
  expect(widgetOrigin('https://intranet', false)).toBeNull();
  expect(widgetOrigin('http://localhost:3195', false)).toBeNull();
  expect(widgetOrigin('http://localhost:3195', true)).toBe('http://localhost:3195');
  expect(widgetOrigin('javascript:alert(1)', true)).toBeNull();
});

test('у каждого виджета свой ключ и свои адреса; один сайт не привязать к двум виджетам; выключенный виджет не встраивается', async () => {
  const { support, sales } = await twoWidgets();
  const [supportKey, salesKey] = [await keyOf(support.accountId), await keyOf(sales.accountId)];
  expect(supportKey).toMatch(/^[0-9a-f]{32}$/);
  expect(salesKey).not.toBe(supportKey);

  expect(await saveWidgetOrigins(admin(), { accountId: support.accountId, origins: ['https://smartup.uz/', 'https://www.smartup.uz', ''] })).toEqual(['https://smartup.uz', 'https://www.smartup.uz']);
  await saveWidgetOrigins(admin(), { accountId: sales.accountId, origins: ['https://sales.smartup.uz'] });
  await expect(saveWidgetOrigins(admin(), { accountId: sales.accountId, origins: ['https://sales.smartup.uz', 'https://smartup.uz'] })).rejects.toMatchObject({ code: 'origin_taken' });
  await expect(saveWidgetOrigins(admin(), { accountId: sales.accountId, origins: ['https://sales.smartup.uz/path'] })).rejects.toMatchObject({ code: 'invalid_input' });
  // Отказ ничего не поменял: у виджета продаж прежний адрес.
  expect((await siteWidgets(admin())).find((w) => w.accountId === sales.accountId)?.origins).toEqual(['https://sales.smartup.uz']);

  // Прокси этого процесса получил список сразу после сохранения (загрузчик из src/wiring.ts).
  await refreshEmbedOrigins();
  expect(await siteWidgetAncestors(salesKey)).toEqual(['https://sales.smartup.uz']);
  const byKey = await siteWidgetOrigins();
  expect(byKey.get(supportKey)).toEqual(['https://smartup.uz', 'https://www.smartup.uz']);
  expect(byKey.get(salesKey)).toEqual(['https://sales.smartup.uz']);

  // Снятие адреса и журнал: добавленные и снятые адреса, без лишнего.
  await saveWidgetOrigins(admin(), { accountId: support.accountId, origins: ['https://smartup.uz'] });
  expect(await audit('channel.origins_saved', support.accountId)).toEqual([
    { added: ['https://smartup.uz', 'https://www.smartup.uz'], removed: [] },
    { added: [], removed: ['https://www.smartup.uz'] },
  ]);
  // Освободившийся адрес можно отдать другому виджету.
  await saveWidgetOrigins(admin(), { accountId: sales.accountId, origins: ['https://sales.smartup.uz', 'https://www.smartup.uz'] });

  await pools.root.query(`update hdh_accounts set status = 'disabled' where account_id = $1`, [sales.accountId]);
  expect((await siteWidgetOrigins()).has(salesKey)).toBe(false);

  // Адреса правит только администратор; адреса у бота не задаются.
  await expect(saveWidgetOrigins(staffCtx(f.l1), { accountId: support.accountId, origins: [] })).rejects.toMatchObject({ code: 'forbidden' });
});

test('профиль: только администратор, журнал "было и стало", значения вне списка отклоняются', async () => {
  const { sales } = await twoWidgets();
  expect((await channelProfiles(admin(), [sales.accountId])).get(sales.accountId)).toEqual({ purpose: 'support', queue: 'l1', aiEnabled: true, helpSiteId: null });
  await saveChannelProfile(admin(), { accountId: sales.accountId, purpose: 'sales', queue: 'l2', aiEnabled: false });
  expect((await channelProfiles(admin(), [sales.accountId])).get(sales.accountId)).toEqual({ purpose: 'sales', queue: 'l2', aiEnabled: false, helpSiteId: null });
  expect(await audit('channel.profile_saved', sales.accountId)).toEqual([
    { kind: 'webchat_site', before: { purpose: 'support', queue: 'l1', aiEnabled: true, helpSiteId: null }, after: { purpose: 'sales', queue: 'l2', aiEnabled: false, helpSiteId: null } },
  ]);
  // Повтор без изменений журнал не пишет.
  await saveChannelProfile(admin(), { accountId: sales.accountId, purpose: 'sales', queue: 'l2', aiEnabled: false });
  expect(await audit('channel.profile_saved', sales.accountId)).toHaveLength(1);

  await expect(saveChannelProfile(admin(), { accountId: sales.accountId, purpose: 'marketing', queue: 'l1', aiEnabled: true })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveChannelProfile(admin(), { accountId: sales.accountId, purpose: 'sales', queue: 'marketing', aiEnabled: true })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveChannelProfile(admin(), { accountId: randomUUID(), purpose: 'sales', queue: 'l1', aiEnabled: true })).rejects.toMatchObject({ code: 'not_found' });
  await expect(saveChannelProfile(staffCtx(f.care), { accountId: sales.accountId, purpose: 'support', queue: 'l1', aiEnabled: true })).rejects.toMatchObject({ code: 'forbidden' });
  // База сама не пускает очередь вне списка.
  await expect(pools.root.query(`update hdh_account_profiles set queue = 'marketing' where account_id = $1`, [sales.accountId])).rejects.toThrow(/hdh_account_profiles_c2/);
});

test('справка в профиле чата сайта (EXT1-4d): только существующая справка, чат без AI ищет статьи только в ней', async () => {
  const { support } = await twoWidgets();
  const staff = await readerStaff();
  const managers = staffCtx(staff.admin);
  await saveSpace(managers, { code: 'partners', names: { ru: 'Партнёры' }, maxAudience: 'public' });
  await saveHelpSite(managers, { code: 'partners', site: { code: 'partners', accent: 'teal' } });
  const siteId = (await helpSiteChoices())[0]!.siteId;
  const partner = await article(staff, { title: 'Подключение партнёра zqchat', doc: docWith({ text: 'Партнёр подключает клиента zqchat' }) });
  await saveSolutionMeta(staffCtx(staff.care), { number: partner.number, moduleId: staff.moduleId, audience: 'public', spaceCode: 'partners' });
  const main = await article(staff, { title: 'Подключение клиента zqchat', doc: docWith({ text: 'Клиент подключается zqchat' }) });
  for (const d of [partner, main]) await runIndexJob({ type: 'system', job: 'kb.index' }, { articleId: d.articleId });

  await expect(saveChannelProfile(admin(), { accountId: support.accountId, purpose: 'partners', queue: 'l1', aiEnabled: false, helpSiteId: randomUUID() })).rejects.toMatchObject({ code: 'invalid_input' });
  await saveChannelProfile(admin(), { accountId: support.accountId, purpose: 'partners', queue: 'l1', aiEnabled: false, helpSiteId: siteId });
  expect((await channelProfiles(admin(), [support.accountId])).get(support.accountId)).toMatchObject({ helpSiteId: siteId });

  const { token } = await startVisitorSession({ name: 'Партнёр', phone: '+998901234510', locale: 'ru', widget: await keyOf(support.accountId) }, guard());
  const reply = await visitorMessage(token, { text: 'zqchat' }, { rateKey: `kb-answer:test:${randomUUID()}` });
  const numbers = (reply.bot as { articles: { number: number }[] }).articles.map((a) => a.number);
  expect(numbers).toEqual([partner.number]);

  // Справку убрали: профиль снова на общей справке (ссылка обнуляется базой), чат ищет без статей справок.
  await saveHelpSite(managers, { code: 'partners', site: null });
  expect((await channelProfiles(admin(), [support.accountId])).get(support.accountId)).toMatchObject({ helpSiteId: null });
});

test('посетитель виджета продаж: приветствие продаж, ответ без AI, обращение в очереди профиля с названием виджета в резюме', async () => {
  const { support, sales } = await twoWidgets();
  await saveChannelProfile(admin(), { accountId: sales.accountId, purpose: 'sales', queue: 'care', aiEnabled: false });
  const salesKey = await keyOf(sales.accountId);
  expect(await visitorWidget({ key: salesKey })).toMatchObject({ purpose: 'sales' });
  expect(await visitorWidget({ key: null })).toMatchObject({ purpose: 'support' });
  // CR-1 (решение 0389 п.14): срок ответа для шапки чата сайта, вне рабочего времени null.
  expect((await visitorWidget({ key: null })).replyMinutes === null || typeof (await visitorWidget({ key: null })).replyMinutes === 'number').toBe(true);
  await expect(visitorWidget({ key: 'f'.repeat(32) })).rejects.toMatchObject({ code: 'site_chat_off' });

  const { token } = await startVisitorSession({ name: 'Дилноза', phone: '+998901234500', locale: 'ru', widget: salesKey }, guard());
  const session = (await pools.root.query(`select account_id from hdh_visitor_sessions where token_hash = encode(sha256($1::bytea), 'hex')`, [token])).rows[0];
  expect(session.account_id).toBe(sales.accountId);

  // AI выключен в профиле: чат-бот только ищет статьи, модель не вызывается.
  const reply = await visitorMessage(token, { text: 'Сколько стоит подключение?' }, { rateKey: `kb-answer:test:${randomUUID()}` });
  expect(reply.bot).toMatchObject({ status: 'no_answer' });
  expect(stub.calls).toHaveLength(0);

  const { number } = await visitorHandoff(token);
  const ticket = (await pools.root.query(`select ticket_id, queue from hdt_tickets where number = $1`, [number])).rows[0];
  expect(ticket.queue).toBe('care');
  const note = (await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and is_internal`, [ticket.ticket_id])).rows[0].body as string;
  expect(note).toContain('Виджет: Сайт продаж, назначение: продажи');

  // Без ключа: основной чат сайта (поддержка), первая линия.
  const plain = await startVisitorSession({ name: 'Бахтиёр', phone: '+998901234501', locale: 'ru' }, guard());
  const plainTicket = await visitorHandoff(plain.token);
  expect((await pools.root.query(`select queue from hdt_tickets where number = $1`, [plainTicket.number])).rows[0].queue).toBe('l1');
  expect(support.accountId).toBeDefined();

  // Неизвестный ключ и выключенный виджет: чат недоступен, как у выключенного канала.
  await expect(startVisitorSession({ name: 'Гость', phone: '+998901234502', locale: 'ru', widget: 'f'.repeat(32) }, guard())).rejects.toMatchObject({ code: 'site_chat_off' });
  await pools.root.query(`update hdh_accounts set status = 'disabled' where account_id = $1`, [sales.accountId]);
  await expect(startVisitorSession({ name: 'Гость', phone: '+998901234503', locale: 'ru', widget: salesKey }, guard())).rejects.toMatchObject({ code: 'site_chat_off' });
});

test('профиль бота Telegram: обращение в очереди профиля, помощник первой линии не запускается при выключенном AI', async () => {
  const account = await telegramAccountRow();
  await pools.root.query(`insert into hdh_account_profiles (account_id, purpose, queue, ai_enabled) values ($1, 'partners', 'l2', false)`, [account.accountId]);
  const from = { id: ++nextTg, first_name: 'Алишер' };
  await linkTelegramFixture(f.aUser, from.id);
  await deliverTelegram(account, tgMessage(from, 'Вопрос по партнёрскому договору'));
  const impact = (await botNotices(account.accountId, from.id)).filter((n) => n.template === 'channel_notice').at(-1)?.payload as { notice: string; anchor: string };
  await deliverTelegram(account, tgButton(from, `i:minor:${impact.anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const row = (await pools.root.query(`select queue, ai_state from hdt_tickets where ticket_id = $1`, [ticket!.ticket_id])).rows[0];
  expect(row.queue).toBe('l2');
  expect(row.ai_state).not.toBe('active');
  expect(box.jobs.sent.filter((j) => j.name === 'ai.first_line' && j.data.ticketId === ticket!.ticket_id)).toEqual([]);

  // Контроль: без строки профиля первая линия и помощник.
  await pools.root.query(`delete from hdh_account_profiles where account_id = $1`, [account.accountId]);
  const other = { id: ++nextTg, first_name: 'Бобур' };
  await linkTelegramFixture(f.bUser, other.id);
  await deliverTelegram(account, tgMessage(other, 'Не печатается чек после обновления'));
  const impact2 = (await botNotices(account.accountId, other.id)).filter((n) => n.template === 'channel_notice').at(-1)?.payload as { notice: string; anchor: string };
  await deliverTelegram(account, tgButton(other, `i:minor:${impact2.anchor}`));
  const [control] = await ticketsOfThread(account.accountId, String(other.id));
  expect((await pools.root.query(`select queue from hdt_tickets where ticket_id = $1`, [control!.ticket_id])).rows[0].queue).toBe('l1');
  expect(box.jobs.sent.some((j) => j.name === 'ai.first_line' && j.data.ticketId === control!.ticket_id)).toBe(true);
});
