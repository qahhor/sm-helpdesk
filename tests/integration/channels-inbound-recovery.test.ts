import { afterEach, expect, test } from 'vitest';
import { testAdapter } from '@/modules/hdh/adapters/test';
import { processInbound } from '@/modules/hdh/api/jobs';
import { putTestChannelFile, setChannelAdapterForTests } from '@/modules/hdh/testing';
import { opsAlertText } from '@/modules/hdn/api/ops';
import { ensureOrg, verifiedClientFixture } from './helpers/auth';
import { ageTickets, CHANNEL_SYSTEM, channelsPerTest, deliver, event, type EventInput, linkTestIdentity, outboxOf, post, testAccount, ticketsOfThread, uid } from './helpers/channels';
import { pools } from './helpers/db';

// Проверка 08.12.2026 (ТЗ 19.20 "сообщение не теряется"): сбой посреди разбора ждущих сообщений кнопкой, файл,
// который канал так и не отдал, и событие с исчерпанными попытками разбора. Канал: заглушка test.

const box = channelsPerTest();
afterEach(async () => {
  setChannelAdapterForTests('test', null);
  await pools.root.query(`delete from hdc_settings where code = 'notify.oncall_emails'`);
});

const notices = async (accountId: string, chat: string) => (await outboxOf(accountId, chat)).filter((o) => o.template === 'channel_notice').map((o) => o.payload.notice);
const PDF = { name: 'счёт.pdf', size: 20, mime: 'application/pdf' };

async function linkedClient(): Promise<{ userId: string; chat: string }> {
  const orgId = await ensureOrg('Клиент канала');
  const user = await verifiedClientFixture(`${uid('rec')}@example.uz`, { orgId });
  const chat = uid('chat');
  await linkTestIdentity(user.userId, chat);
  return { userId: user.userId, chat };
}

/** Событие записано вебхуком, но ещё не разобрано. */
async function received(account: { accountId: string; key: string }, e: EventInput): Promise<string> {
  const raw = event(e);
  expect((await post(account.key, raw)).status).toBe(200);
  return (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, raw.id])).rows[0].inbound_id as string;
}

test('кнопка разбирает ждущие сообщения, на втором сбой: повтор задачи дописывает остальные в то же обращение, а не отвечает "выбор устарел"', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  await deliver(account, { chat: client.chat, text: 'Старое обращение' });
  await ageTickets((await ticketsOfThread(account.accountId, client.chat)).map((t) => t.ticket_id));
  const first = await deliver(account, { chat: client.chat, text: 'Раз' });
  const second = await deliver(account, { chat: client.chat, text: 'Два', file: { id: 'f-two', ...PDF } });
  const third = await deliver(account, { chat: client.chat, text: 'Три' });
  expect([first.result, second.result, third.result]).toEqual(['awaiting_choice', 'awaiting_choice', 'awaiting_choice']);
  putTestChannelFile('f-two', new TextEncoder().encode('%PDF-1.4 тест'), 'application/pdf');
  // Канал один раз не отдаёт файл второго сообщения.
  let failures = 1;
  setChannelAdapterForTests('test', {
    ...testAdapter,
    async fetchFile(...args) {
      if (failures-- > 0) throw new Error('канал: файл недоступен');
      return testAdapter.fetchFile(...args);
    },
  });
  const button = await received(account, { chat: client.chat, button: `t:new:${first.inboundId}` });
  await expect(processInbound(CHANNEL_SYSTEM, button)).rejects.toThrow('файл недоступен');
  const rows = async () => (await pools.root.query(`select result, ticket_id from hdh_inbound where inbound_id = any($1) order by received_on, inbound_id`, [[first.inboundId, second.inboundId, third.inboundId]])).rows;
  expect((await rows()).map((r) => r.result)).toEqual(['message', 'awaiting_choice', 'awaiting_choice']);

  // Повтор задачи той же кнопки.
  expect(await processInbound(CHANNEL_SYSTEM, button)).toBe('button');
  const done = await rows();
  expect(done.map((r) => r.result)).toEqual(['message', 'message', 'message']);
  expect(new Set(done.map((r) => r.ticket_id)).size).toBe(1);
  expect(done[0].ticket_id).not.toBeNull();
  expect(await notices(account.accountId, client.chat)).not.toContain('choice_expired');
  expect((await pools.root.query(`select body from hdt_ticket_messages where ticket_id = $1 order by created_on`, [done[0].ticket_id])).rows.map((r) => r.body)).toEqual(['Два', 'Три']);
  expect((await pools.root.query(`select result from hdh_inbound where inbound_id = $1`, [button])).rows[0].result).toBe('button');

  // Второе нажатие той же кнопки позже: новый вопрос уже другой, старая кнопка к нему не относится.
  await ageTickets((await ticketsOfThread(account.accountId, client.chat)).map((t) => t.ticket_id));
  const later = await deliver(account, { chat: client.chat, text: 'Новый вопрос позже' });
  expect(later.result).toBe('awaiting_choice');
  expect((await deliver(account, { chat: client.chat, button: `t:new:${first.inboundId}` })).result).toBe('button');
  expect((await notices(account.accountId, client.chat)).at(-1)).toBe('choice_expired');
  expect((await pools.root.query(`select result from hdh_inbound where inbound_id = $1`, [later.inboundId])).rows[0].result).toBe('awaiting_choice');
});

test('канал так и не отдал файл: на последней попытке сообщение принято без файла, клиента просят прислать файл ещё раз', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  setChannelAdapterForTests('test', {
    ...testAdapter,
    async fetchFile() {
      throw new Error('канал: файл недоступен');
    },
  });
  const inboundId = await received(account, { chat: client.chat, text: 'Скан счёта во вложении', file: { id: 'f-lost', ...PDF } });
  for (let attempt = 1; attempt <= 4; attempt++) await expect(processInbound(CHANNEL_SYSTEM, inboundId)).rejects.toThrow('файл недоступен');
  expect(await ticketsOfThread(account.accountId, client.chat)).toEqual([]);
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('message');
  const [ticket] = await ticketsOfThread(account.accountId, client.chat);
  const description = (await pools.root.query(`select description from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0].description as string;
  // Текст клиента сохранён, в обращении видно, что файл был и не получен.
  expect(description.startsWith('Скан счёта во вложении')).toBe(true);
  expect(description).toContain('счёт.pdf');
  expect((await pools.root.query(`select count(*)::int as n from hdt_attachments where ticket_id = $1`, [ticket.ticket_id])).rows[0].n).toBe(0);
  expect(await notices(account.accountId, client.chat)).toEqual(['created', 'file_failed']);
  expect((await pools.root.query(`select result from hdh_inbound where inbound_id = $1`, [inboundId])).rows[0].result).toBe('message');
});

test('файл без подписи, который канал не отдал: сообщение всё равно попадает в обращение', async () => {
  const account = await testAccount();
  const client = await linkedClient();
  setChannelAdapterForTests('test', {
    ...testAdapter,
    async fetchFile() {
      throw new Error('канал: файл недоступен');
    },
  });
  const inboundId = await received(account, { chat: client.chat, file: { id: 'f-lost-2', ...PDF } });
  await pools.root.query(`update hdh_inbound set attempts = 4 where inbound_id = $1`, [inboundId]);
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('message');
  const [ticket] = await ticketsOfThread(account.accountId, client.chat);
  expect((await pools.root.query(`select description from hdt_tickets where ticket_id = $1`, [ticket.ticket_id])).rows[0].description).toContain('счёт.pdf');
});

test('попытки разбора исчерпаны: итог failed и сигнал дежурным без данных клиента, один раз', async () => {
  await pools.root.query(`delete from hdc_settings where code = 'notify.oncall_emails'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('notify.oncall_emails', '["duty@smartup24.com"]')`);
  const account = await testAccount();
  const chat = uid('chat');
  const inboundId = await received(account, { chat, name: 'Алишер Валиев', text: 'Секретный текст клиента' });
  await pools.root.query(`update hdh_inbound set attempts = 5 where inbound_id = $1`, [inboundId]);
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('failed');
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('failed');
  const alerts = box.provider.sent.filter((m) => m.idempotencyKey.startsWith('ops-channel_inbound_failed-'));
  expect(alerts).toHaveLength(1);
  expect(alerts[0]!.message.to).toBe('duty@smartup24.com');
  expect(alerts[0]!.message.text).toContain(opsAlertText({ code: 'channel_inbound_failed', count: 1 }));
  expect(alerts[0]!.message.text).not.toContain('Секретный текст');
  expect(alerts[0]!.message.text).not.toContain('Алишер');
  expect(await ticketsOfThread(account.accountId, chat)).toEqual([]);
});
