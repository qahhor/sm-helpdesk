import { afterEach, beforeEach, expect, test } from 'vitest';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { chatView, sendChatMessage } from '@/modules/hdt/api/chat';
import { handleChatMessages } from '@/modules/hdt/api/chat-http';
import { chatsBoard } from '@/modules/hdt/api/chats-board';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { clientCtx, staffCtx } from './helpers/auth';
import { channelsPerTest, ticketsOfThread } from './helpers/channels';
import { enableChat, pools } from './helpers/db';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { botNotices, deliverTelegram, telegramAccountRow, tgButton, tgMessage } from './helpers/telegram-channel';
import { deliverWhatsApp, memoryWhatsAppPerTest, waText, whatsappAccountRow } from './helpers/whatsapp-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха CA, поток А (ТЗ 19.20, строка C-I10; решение 0311): организация с выключенной AI-обработкой пишет в чат портала,
// чат виджета, Telegram и WhatsApp. Модель не вызывается (вызовы считает заглушка), заданий AI в очереди нет, обращение
// у сотрудников, клиент видит состояние "ждёт сотрудника". AI портала включён: выключатель организации - единственная
// причина. Контроль в каждом тесте: та же точка входа у организации с включённым AI ставит задание первой линии.
// Чат на сайте не входит: у посетителя нет организации, выключатель его не касается.

const HUB = process.env.HUB_URL as string;
const SECRET = process.env.EMBED_TOKEN_SECRET as string;
const box = channelsPerTest();
memoryBotPerTest();
memoryWhatsAppPerTest();
let f: Fixture;
let stub: StubAiClient;
let nextTg = 880_000;

beforeEach(async () => {
  f = await seedTwoOrgs();
  // Чат с поддержкой по умолчанию выключен (решение 0304): организациям набора его включают.
  await enableChat(f.orgA.orgId, f.orgB.orgId);
  stub = new StubAiClient();
  setAiClientForTests(stub);
  setEmbedderForTests(createStubEmbedder());
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb)`);
  // Организация A отказалась от AI-обработки, организация B нет (контроль).
  await pools.root.query(`update hdu_organizations set is_ai_enabled = (org_id = $2) where org_id in ($1, $2)`, [f.orgA.orgId, f.orgB.orgId]);
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
});
afterEach(() => {
  setAiClientForTests();
  setEmbedderForTests(null);
});

const aiJobs = (ticketId: string) => box.jobs.sent.filter((j) => j.name.startsWith('ai.') && j.data.ticketId === ticketId).map((j) => j.name);
const ticketRow = (ticketId: string) => pools.root.query(`select ai_state, mode, assignee_id, status, org_id from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);
const aiRuns = () => pools.root.query(`select count(*)::int as n from hda_runs`).then((r) => r.rows[0].n as number);

/** Модель не вызвана, заданий AI нет, помощник не включён. */
async function expectNoAi(ticketId: string): Promise<void> {
  expect(aiJobs(ticketId)).toEqual([]);
  expect(stub.calls).toHaveLength(0);
  expect(await aiRuns()).toBe(0);
  expect((await ticketRow(ticketId)).ai_state).not.toBe('active');
}

/** Живой чат клиента без помощника: в "Чатах" среди ждущих сотрудника, клиент видит "ждёт сотрудника". */
async function expectWaitingChat(ticketId: string, number: number, member: Fixture['aUser']): Promise<void> {
  expect(await ticketRow(ticketId)).toMatchObject({ mode: 'live', org_id: f.orgA.orgId });
  const board = await chatsBoard(staffCtx(f.l1));
  expect(board.waiting.map((c) => c.number)).toContain(number);
  expect(board.ai.map((c) => c.number)).not.toContain(number);
  const view = await chatView(await clientCtx(member), { state: '1' });
  expect(view.ticket).toMatchObject({ number, aiAnswering: false });
}

test('C-I10: portal chat of an organization with AI processing off never reaches the model and waits for staff', async () => {
  const sent = await sendChatMessage(await clientCtx(f.aUser), { body: 'Не печатается чек после обновления' });
  expect(sent.created).toBe(true);
  // Второе сообщение того же чата тоже не будит помощника.
  await sendChatMessage(await clientCtx(f.aUser), { body: 'На всех кассах' });
  await expectNoAi(sent.ticketId);
  await expectWaitingChat(sent.ticketId, sent.number, f.aUser);

  const control = await sendChatMessage(await clientCtx(f.bUser), { body: 'Не печатается чек после обновления' });
  expect(aiJobs(control.ticketId)).toContain('ai.first_line');
});

test('C-I10: widget chat of an organization with AI processing off never reaches the model and waits for staff', async () => {
  const post = async (member: Fixture['aUser'], orgId: string, body: string) => {
    const token = await signEmbedToken({ userId: member.userId, orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
    const response = await handleChatMessages(
      new Request(`${HUB}/api/chat/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: HUB, 'sec-fetch-site': 'same-origin' },
        body: JSON.stringify({ body }),
      }),
    );
    expect(response.status).toBe(201);
    const { number } = (await response.json()) as { number: number };
    const row = (await pools.root.query(`select ticket_id, source from hdt_tickets where number = $1`, [number])).rows[0] as { ticket_id: string; source: string };
    return { number, ticketId: row.ticket_id, source: row.source };
  };
  const sent = await post(f.aUser, f.orgA.orgId, 'Касса не открывается в виджете');
  expect(sent.source).toBe('chat');
  await expectNoAi(sent.ticketId);
  await expectWaitingChat(sent.ticketId, sent.number, f.aUser);

  const control = await post(f.bUser, f.orgB.orgId, 'Касса не открывается в виджете');
  expect(aiJobs(control.ticketId)).toContain('ai.first_line');
});

/** Обращение из личного диалога Telegram привязанного клиента: сообщение, вопрос о влиянии, кнопка. */
async function telegramTicket(account: { accountId: string; key: string }, member: Fixture['aUser']) {
  const from = { id: ++nextTg, first_name: 'Алишер' };
  await linkTelegramFixture(member, from.id);
  await deliverTelegram(account, tgMessage(from, 'Совсем редкий вопрос без решения'));
  const impact = (await botNotices(account.accountId, from.id)).filter((n) => n.template === 'channel_notice').at(-1)?.payload as { notice: string; anchor: string };
  expect(impact.notice).toBe('impact');
  await deliverTelegram(account, tgButton(from, `i:minor:${impact.anchor}`));
  const [ticket] = await ticketsOfThread(account.accountId, String(from.id));
  const notices = (await botNotices(account.accountId, from.id)).filter((n) => n.template === 'channel_notice').map((n) => n.payload.notice);
  return { ticketId: ticket!.ticket_id as string, notices };
}

test('C-I10: Telegram dialog of an organization with AI processing off never reaches the model, the ticket stays with staff', async () => {
  const account = await telegramAccountRow();
  const { ticketId, notices } = await telegramTicket(account, f.aUser);
  await expectNoAi(ticketId);
  expect(await ticketRow(ticketId)).toMatchObject({ org_id: f.orgA.orgId, status: 'new', assignee_id: null });
  // Клиент получил номер обращения и срок ответа сотрудника, ответа помощника нет.
  expect(notices.at(-1)).toBe('created');
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_messages where ticket_id = $1 and author_type = 'ai'`, [ticketId])).rows[0].n).toBe(0);

  const control = await telegramTicket(account, f.bUser);
  expect(aiJobs(control.ticketId)).toContain('ai.first_line');
});

test('C-I10: WhatsApp message of an organization with AI processing off never reaches the model, the ticket stays with staff', async () => {
  const account = await whatsappAccountRow();
  const ticketOf = async (member: Fixture['aUser'], waId: string) => {
    await pools.root.query(`insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, 'phone', $2, '', 'linked', now(), 'staff')`, [member.userId, `+${waId}`]);
    const msg = waText({ waId, name: 'Алишер' }, 'Не печатается чек');
    await deliverWhatsApp(account, msg.body, [`m:${msg.id}`]);
    const [ticket] = await ticketsOfThread(account.accountId, waId);
    return ticket!.ticket_id as string;
  };
  const ticketId = await ticketOf(f.aUser, '998901120001');
  await expectNoAi(ticketId);
  expect(await ticketRow(ticketId)).toMatchObject({ org_id: f.orgA.orgId, status: 'new', assignee_id: null });
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_messages where ticket_id = $1 and author_type = 'ai'`, [ticketId])).rows[0].n).toBe(0);

  const control = await ticketOf(f.bUser, '998901120002');
  expect(aiJobs(control)).toContain('ai.first_line');
});
