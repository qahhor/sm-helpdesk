import { expect, test } from 'vitest';
import { continueLink } from '@/modules/hdh/api/continue';
import { createWhatsAppLinkCode } from '@/modules/hdu/api/whatsapp';
import { clientCtx } from './helpers/auth';
import { ageTickets, channelsPerTest, ticketsOfThread } from './helpers/channels';
import { pools } from './helpers/db';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { botNotices, deliverTelegram, noticeKinds, telegramAccountRow, tgMessage } from './helpers/telegram-channel';
import { deliverWhatsApp, memoryWhatsAppPerTest, waText, whatsappAccountRow } from './helpers/whatsapp-channel';
import { seedTwoOrgs } from './isolation/fixture';

// CR-12 разбора Crisp (решение 0526): "Продолжить в Telegram или WhatsApp". Кнопка портала ведёт в бот с номером
// обращения; привязанный аккаунт автора связывает обращение с личным диалогом, следующие сообщения идут в него.

channelsPerTest();
memoryBotPerTest();
memoryWhatsAppPerTest();
let nextId = 991_000;
const person = () => ({ id: ++nextId, first_name: 'Алишер' });

const messagesOf = (ticketId: string) =>
  pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 and author_type = 'client' order by created_on`, [ticketId]).then((r) => r.rows.map((x) => x.body as string));
const lastNotice = async (accountId: string, chat: number) => (await botNotices(accountId, chat)).filter((n) => n.template === 'channel_notice').at(-1);

test('Telegram: привязанный автор по /start t<номер> продолжает обращение, сообщение без вопроса идёт в него', async () => {
  const f = await seedTwoOrgs();
  const account = await telegramAccountRow();
  const from = person();
  await linkTelegramFixture(f.aUser, from.id);
  const ticket = f.tickets.aOrg;
  // Обращение давно без активности: без выбора кнопкой бот спросил бы "к какому обращению".
  await ageTickets([ticket.ticketId]);

  expect((await deliverTelegram(account, tgMessage(from, `/start t${ticket.number}`))).result).toBe('command');
  const notice = await lastNotice(account.accountId, from.id);
  expect(notice?.payload).toMatchObject({ notice: 'continued', number: ticket.number });
  expect(notice?.ticket_id).toBe(ticket.ticketId);
  expect((await ticketsOfThread(account.accountId, String(from.id))).map((t) => t.ticket_id)).toEqual([ticket.ticketId]);

  expect((await deliverTelegram(account, tgMessage(from, 'Скриншот ошибки ниже'))).result).toBe('message');
  expect(await messagesOf(ticket.ticketId)).toContain('Скриншот ошибки ниже');
  // /new снимает выбор: следующее сообщение начинает новое обращение.
  await deliverTelegram(account, tgMessage(from, '/new'));
  const thread = (await pools.root.query(`select settings from hdh_threads where account_id = $1 and external_id = $2`, [account.accountId, String(from.id)])).rows[0];
  expect(thread.settings.focus).toBeDefined();
});

test('Telegram: чужое, закрытое обращение и гость не связываются; ответ как на несуществующий номер', async () => {
  const f = await seedTwoOrgs();
  const account = await telegramAccountRow();
  const from = person();
  await linkTelegramFixture(f.aUser, from.id);
  // Обращение другого человека той же организации и другой организации.
  const other = (await pools.root.query(`select number::int as number from hdt_tickets where org_id = $1 and author_id <> $2 limit 1`, [f.orgA.orgId, f.aUser.userId])).rows[0].number as number;
  await deliverTelegram(account, tgMessage(from, `/start t${other}`));
  await deliverTelegram(account, tgMessage(from, `/start t${f.tickets.bOrg.number}`));
  await pools.root.query(`update hdt_tickets set status = 'closed' where ticket_id = $1`, [f.tickets.aMine.ticketId]);
  await deliverTelegram(account, tgMessage(from, `/start t${f.tickets.aMine.number}`));
  expect(await noticeKinds(account.accountId, from.id)).toEqual(['not_found', 'not_found', 'not_found']);
  expect(await ticketsOfThread(account.accountId, String(from.id))).toEqual([]);

  const guest = person();
  await deliverTelegram(account, tgMessage(guest, `/start t${f.tickets.aOrg.number}`));
  expect((await noticeKinds(account.accountId, guest.id))[0]).toBe('link_prompt');
  expect(await ticketsOfThread(account.accountId, String(guest.id))).toEqual([]);
});

test('Telegram: ссылка портала без привязки привязывает аккаунт и продолжает обращение одним переходом', async () => {
  const f = await seedTwoOrgs();
  const account = await telegramAccountRow();
  const ctx = await clientCtx(f.aUser);
  const link = await continueLink(ctx, { number: f.tickets.aOrg.number, via: 'telegram' });
  if (!('url' in link)) throw new Error(link.error);
  const start = new URL(link.url).searchParams.get('start') ?? '';
  expect(start).toMatch(new RegExp(`^[A-Za-z0-9_-]{43}t${f.tickets.aOrg.number}$`));
  const from = person();
  expect((await deliverTelegram(account, tgMessage(from, `/start ${start}`))).result).toBe('command');
  expect((await pools.root.query(`select user_id, verified from hdu_contact_identities where kind = 'telegram' and external_id = $1`, [String(from.id)])).rows).toEqual([{ user_id: f.aUser.userId, verified: 'linked' }]);
  expect(await noticeKinds(account.accountId, from.id)).toEqual(['menu', 'continued']);
  expect((await ticketsOfThread(account.accountId, String(from.id))).map((t) => t.ticket_id)).toEqual([f.tickets.aOrg.ticketId]);
  // Код не остаётся в сыром событии.
  expect(JSON.stringify((await pools.root.query(`select raw from hdh_inbound where account_id = $1 order by received_on desc limit 1`, [account.accountId])).rows[0].raw)).not.toContain(start.slice(0, 43));

  // Привязан: ссылка без кода. Чужое и закрытое обращение ссылки не получают.
  const again = await continueLink(ctx, { number: f.tickets.aOrg.number, via: 'telegram' });
  expect(again).toEqual({ url: `https://t.me/hub_test_bot?start=t${f.tickets.aOrg.number}` });
  expect(await continueLink(ctx, { number: f.tickets.bOrg.number, via: 'telegram' })).toEqual({ error: 'not_found' });
  await pools.root.query(`update hdt_tickets set status = 'closed' where ticket_id = $1`, [f.tickets.aMine.ticketId]);
  expect(await continueLink(ctx, { number: f.tickets.aMine.number, via: 'telegram' })).toEqual({ error: 'closed' });
  expect(await continueLink(ctx, { number: -1, via: 'telegram' })).toEqual({ error: 'not_found' });
});

test('WhatsApp: "SMARTUP <код> #номер" привязывает и продолжает, "SMARTUP #номер" у привязанного продолжает', async () => {
  const f = await seedTwoOrgs();
  const account = await whatsappAccountRow();
  const { code } = (await createWhatsAppLinkCode(await clientCtx(f.aUser))) as { code: string };
  const first = waText({ waId: '998901110301', name: 'Алишер' }, `SMARTUP ${code} #${f.tickets.aOrg.number}`);
  await deliverWhatsApp(account, first.body, [`m:${first.id}`]);
  expect((await pools.root.query(`select user_id, verified from hdu_contact_identities where kind = 'whatsapp' and external_id = '998901110301'`)).rows).toEqual([{ user_id: f.aUser.userId, verified: 'linked' }]);
  expect(JSON.stringify((await pools.root.query(`select raw from hdh_inbound where external_event_id = $1`, [`m:${first.id}`])).rows[0].raw)).not.toContain(code);
  expect((await ticketsOfThread(account.accountId, '998901110301')).map((t) => t.ticket_id)).toEqual([f.tickets.aOrg.ticketId]);

  const second = waText({ waId: '998901110301' }, `SMARTUP #${f.tickets.aMine.number}`);
  await deliverWhatsApp(account, second.body, [`m:${second.id}`]);
  expect((await ticketsOfThread(account.accountId, '998901110301')).map((t) => t.ticket_id).sort()).toEqual([f.tickets.aOrg.ticketId, f.tickets.aMine.ticketId].sort());
  const text = waText({ waId: '998901110301' }, 'Дополнение к личному обращению');
  await deliverWhatsApp(account, text.body, [`m:${text.id}`]);
  expect(await messagesOf(f.tickets.aMine.ticketId)).toContain('Дополнение к личному обращению');
});
