import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { PgBoss } from 'pg-boss';
import { bossOptions, createPgBossQueue } from '@/modules/hdc/api';
import { requeueStaleInbound } from '@/modules/hdh/api/jobs';
import { CHANNEL_SYSTEM, channelsPerTest, event, post, testAccount, uid } from './helpers/channels';
import { appUrl, pools } from './helpers/db';

// HDH1, часть Б (разбор hdh-improve.md, Б5 и М1; решение 0600): события одного диалога разбираются по одному и по
// порядку приёма, разные диалоги параллельно. Задача разбора несёт группу "аккаунт:диалог", фоновый процесс держит в
// работе не больше одной задачи группы (groupConcurrency pg-boss).

const box = channelsPerTest();

const groupsOf = (inboundIds: string[]) =>
  inboundIds.map((id) => box.jobs.sent.find((j) => j.name === 'channel.inbound' && j.data.inboundId === id)?.opts?.group ?? null);
const inboundIdOf = async (accountId: string, eventId: unknown) =>
  (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [accountId, eventId])).rows[0].inbound_id as string;

test('задача разбора несёт группу диалога: два события одного чата в одной группе, другой чат в своей', async () => {
  const account = await testAccount();
  const chatA = uid('chat');
  const chatB = uid('chat');
  const ids: string[] = [];
  for (const e of [event({ chat: chatA, text: 'первое' }), event({ chat: chatA, text: 'второе' }), event({ chat: chatB, text: 'другой' })]) {
    expect((await post(account.key, e)).status).toBe(200);
    ids.push(await inboundIdOf(account.accountId, e.id));
  }
  const [a1, a2, b] = groupsOf(ids);
  expect(a1).toBe(`${account.accountId}:${chatA}`);
  expect(a2).toBe(a1);
  expect(b).toBe(`${account.accountId}:${chatB}`);
});

test('повторная постановка зависшего события сохраняет группу диалога', async () => {
  const account = await testAccount();
  const chat = uid('chat');
  const e = event({ chat, text: 'зависло' });
  expect((await post(account.key, e)).status).toBe(200);
  const inboundId = await inboundIdOf(account.accountId, e.id);
  await pools.root.query(`update hdh_inbound set received_on = now() - interval '10 minutes' where inbound_id = $1`, [inboundId]);
  box.jobs.sent.length = 0;
  expect(await requeueStaleInbound(CHANNEL_SYSTEM, new Date())).toBeGreaterThan(0);
  expect(groupsOf([inboundId])).toEqual([`${account.accountId}:${chat}`]);
});

test('pg-boss: пока задача группы в работе, вторая задача той же группы не выдаётся, задача другой группы выдаётся', async () => {
  const boss = new PgBoss(bossOptions(appUrl, 'sender'));
  boss.on('error', () => {});
  await boss.start();
  try {
    const queue = createPgBossQueue(boss);
    const group = `${randomUUID()}:chat`;
    const first = randomUUID();
    const second = randomUUID();
    const other = randomUUID();
    await queue.send('channel.inbound', { inboundId: first }, { group });
    await queue.send('channel.inbound', { inboundId: second }, { group });
    await queue.send('channel.inbound', { inboundId: other }, { group: `${randomUUID()}:chat` });
    const mine = new Set<string>([first, second, other]);
    const fetched = (await boss.fetch('channel.inbound', { batchSize: 50, groupConcurrency: 1 })).filter((j) => mine.has((j.data as { inboundId: string }).inboundId));
    expect(fetched.map((j) => (j.data as { inboundId: string }).inboundId).sort()).toEqual([first, other].sort());
    await boss.complete('channel.inbound', fetched.map((j) => j.id));
    const next = (await boss.fetch('channel.inbound', { batchSize: 50, groupConcurrency: 1 })).filter((j) => mine.has((j.data as { inboundId: string }).inboundId));
    expect(next.map((j) => (j.data as { inboundId: string }).inboundId)).toEqual([second]);
    await boss.complete('channel.inbound', next.map((j) => j.id));
  } finally {
    await boss.stop({ graceful: false });
  }
});

test('обход неразобранных событий идёт по частичному индексу ждущих разбора (HDH1, М2)', async () => {
  const r = await pools.root.query(`select indexdef from pg_indexes where indexname = 'hdh_inbound_i4'`);
  expect(r.rows[0]?.indexdef).toMatch(/\(received_on\) WHERE \(\(processed_on IS NULL\) AND \(result IS NULL\)\)$/);
});
