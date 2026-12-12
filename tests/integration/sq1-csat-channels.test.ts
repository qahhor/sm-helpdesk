import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { setReplyConfigForTests } from '@/modules/hdn/inbound/reply-address';
import { ticketsMinute } from '@/modules/hdt/api';
import { rateByTelegram } from '@/modules/hdt/api/csat-link';
import { handleEmbedTicket } from '@/modules/hdt/api/embed';
import { csatCallbackData } from '@/modules/hdt/csat-link';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { pools } from './helpers/db';
import { REPLY } from './helpers/inbound';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Оценка обращения в виджете и в Telegram (план SQ1, шаг SQ1-2, решение 0422): та же операция rateTx, что у кабинета
// и письма; оценивает только автор, один раз, при 1-3 с причиной.

const HUB = process.env.HUB_URL as string;
const SECRET = process.env.EMBED_TOKEN_SECRET as string;
const SYSTEM = { type: 'system', job: 'tickets.minute' } as const;
memoryBotPerTest();
let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  setReplyConfigForTests(REPLY);
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
  setStorageForTests(new MemoryStorage());
  setJobQueueForTests(new MemoryJobQueue());
});
afterEach(() => {
  setStorageForTests(null);
  setJobQueueForTests(null);
});

const close = (ticketId: string) => pools.root.query(`update hdt_tickets set status = 'closed', closed_on = now(), resolved_on = now() where ticket_id = $1`, [ticketId]);
const row = (ticketId: string) => pools.root.query(`select csat_score, csat_reason from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);
const data = (number: number, userId: string, score: number, reason?: 'slow' | 'not_solved' | 'unclear' | 'other') => csatCallbackData({ number, userId, score, ...(reason ? { reason } : {}) }, REPLY.secret);

test('Telegram: кнопка автора ставит оценку один раз; чужое нажатие и подделка не действуют; журнал с каналом', async () => {
  const t = f.tickets.aMine;
  await close(t.ticketId);
  expect(await rateByTelegram(f.bUser.userId, data(t.number, f.aUser.userId, 5))).toEqual({ ok: false, code: 'invalid' });
  expect(await rateByTelegram(f.aUser.userId, data(t.number, f.aUser.userId, 5).replace(/.$/, (c) => (c === '0' ? '1' : '0')))).toEqual({ ok: false, code: 'invalid' });
  expect(await rateByTelegram(f.aUser.userId, data(t.number, f.aUser.userId, 5))).toEqual({ ok: true, number: t.number, score: 5 });
  expect(await row(t.ticketId)).toEqual({ csat_score: 5, csat_reason: null });
  expect(await rateByTelegram(f.aUser.userId, data(t.number, f.aUser.userId, 4))).toEqual({ ok: false, code: 'already_rated' });
  const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'ticket.rated_by_link' and object_id = $1`, [t.ticketId]);
  expect(audit.rows.map((r) => r.diff)).toEqual([{ score: 5, channel: 'telegram' }]);
});

test('Telegram: оценка 1-3 сначала просит причину кнопками, причина ставит оценку; открытое обращение не оценивается', async () => {
  const t = f.tickets.aMine;
  expect(await rateByTelegram(f.aUser.userId, data(t.number, f.aUser.userId, 4))).toEqual({ ok: false, code: 'not_closed' });
  await close(t.ticketId);
  const asked = await rateByTelegram(f.aUser.userId, data(t.number, f.aUser.userId, 2));
  expect(asked).toMatchObject({ ok: false, code: 'need_reason', number: t.number });
  if (asked.ok || asked.code !== 'need_reason') throw new Error('нужна причина');
  expect(asked.choices.map((c) => c.reason)).toEqual(['slow', 'not_solved', 'unclear', 'other']);
  expect(await row(t.ticketId)).toEqual({ csat_score: null, csat_reason: null });
  const slow = asked.choices.find((c) => c.reason === 'slow')!;
  expect(Buffer.byteLength(slow.data)).toBeLessThanOrEqual(64);
  expect(await rateByTelegram(f.aUser.userId, slow.data)).toEqual({ ok: true, number: t.number, score: 2 });
  expect(await row(t.ticketId)).toEqual({ csat_score: 2, csat_reason: 'slow' });
});

test('Telegram: сообщение автору о закрытии несёт пять кнопок оценки', async () => {
  const t = f.tickets.aMine;
  await linkTelegramFixture(f.aUser, 77001);
  await pools.root.query(`update hdt_tickets set status = 'resolved', resolved_on = now() - interval '30 days', resolution_type = 'solved' where ticket_id = $1`, [t.ticketId]);
  await ticketsMinute(SYSTEM, new Date());
  const sent = (await pools.root.query(`select payload from hdn_outbox where ticket_id = $1 and channel = 'telegram' and template = 'ticket_status'`, [t.ticketId])).rows;
  expect(sent).toHaveLength(1);
  expect(sent[0].payload.rateData).toEqual([1, 2, 3, 4, 5].map((score) => data(t.number, f.aUser.userId, score)));
});

test('виджет: автор оценивает закрытое обращение тем же действием; при 1-3 без причины отказ', async () => {
  const t = f.tickets.aMine;
  await close(t.ticketId);
  const token = await signEmbedToken({ userId: f.aUser.userId, orgId: f.orgA.orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
  const call = (body?: unknown) =>
    handleEmbedTicket(
      new Request(`${HUB}/api/embed/tickets/${t.number}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      String(t.number),
    );
  expect((await (await call()).json()).can.rate).toBe(true);
  expect((await call({ action: 'rate', score: 2 })).status).toBe(400);
  const rated = await call({ action: 'rate', score: 3, reason: 'unclear' });
  expect(rated.status).toBe(200);
  expect((await rated.json()).can.rate).toBe(false);
  expect(await row(t.ticketId)).toEqual({ csat_score: 3, csat_reason: 'unclear' });
});
