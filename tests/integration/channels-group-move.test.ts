import { beforeEach, expect, test } from 'vitest';
import { bindGroup, unbindGroup } from '@/modules/hdh/api/groups';
import { requeueStaleInbound } from '@/modules/hdh/api/jobs';
import { staffCtx } from './helpers/auth';
import { CHANNEL_SYSTEM, channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { memoryBotPerTest } from './helpers/telegram';
import { deliverTelegram, telegramAccountRow } from './helpers/telegram-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// HDH1, часть И (разбор hdh-improve.md, Б11; решение 0600). Смена организации группы пишет сотрудник, а связи
// обращений с группой меняет только система: это две транзакции. Первая ставит отметку linksStale, вторая снимает связи
// и отметку. Если процесс упал между ними, минутный обход каналов доделывает второй шаг.

channelsPerTest();
memoryBotPerTest();
let f: Fixture;
let groupSerial = 2_000_000;
let updateSerial = 9_000_000;
beforeEach(async () => {
  f = await seedTwoOrgs();
});

async function boundGroup() {
  const account = await telegramAccountRow();
  const chat = -(++groupSerial);
  await deliverTelegram(account, {
    update_id: ++updateSerial,
    my_chat_member: { chat: { id: chat, type: 'supergroup', title: 'Клиент' }, from: { id: 1001, is_bot: false, first_name: 'Админ' }, date: Math.floor(Date.now() / 1000), new_chat_member: { status: 'member', user: { id: 1, is_bot: true, first_name: 'hub' } } },
  });
  const thread = (await pools.root.query(`select thread_id from hdh_threads where account_id = $1 and external_id = $2`, [account.accountId, String(chat)])).rows[0];
  await bindGroup(staffCtx(f.care), { threadId: thread.thread_id, orgId: f.orgA.orgId });
  await pools.root.query(`insert into hdh_ticket_links (ticket_id, thread_id) values ($1, $2)`, [f.tickets.aOrg.ticketId, thread.thread_id]);
  return thread.thread_id as string;
}
const state = async (threadId: string) => ({
  links: (await pools.root.query(`select is_active from hdh_ticket_links where thread_id = $1`, [threadId])).rows.map((r) => r.is_active),
  stale: (await pools.root.query(`select settings ->> 'linksStale' as stale from hdh_threads where thread_id = $1`, [threadId])).rows[0].stale,
});

test('перепривязка к другой организации: связи прежних обращений сняты, отметки не остаётся', async () => {
  const threadId = await boundGroup();
  await bindGroup(staffCtx(f.care), { threadId, orgId: f.orgB.orgId });
  expect(await state(threadId)).toEqual({ links: [false], stale: null });
});

test('второй шаг не дошёл (процесс упал): минутный обход снимает связи прежней организации и отметку', async () => {
  const threadId = await boundGroup();
  // Состояние после первой транзакции: организация сменилась, отметка стоит, связи ещё активны.
  await pools.root.query(`update hdh_threads set org_id = $2, settings = settings || '{"linksStale": true}'::jsonb where thread_id = $1`, [threadId, f.orgB.orgId]);
  await requeueStaleInbound(CHANNEL_SYSTEM, new Date());
  expect(await state(threadId)).toEqual({ links: [false], stale: null });
});

test('отвязка тоже снимает связи', async () => {
  const threadId = await boundGroup();
  await unbindGroup(staffCtx(f.care), { threadId });
  expect(await state(threadId)).toEqual({ links: [false], stale: null });
});
