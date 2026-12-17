import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { withActor } from '@/db/with-actor';
import { dispatchOutbox, enqueueTx, type OutboxItem } from '@/modules/hdn/api/outbox';
import { createMemoryEmailProvider, type MemoryEmailProvider } from '@/modules/hdn/testing';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Часы приложения и базы расходятся на миллисекунды: в рабочей среде это разные узлы, на Windows Date.now() идёт с
// шагом системного таймера (до 15,6 мс). Срок попытки строка получает по часам базы (now() при записи), а запуск
// отправки сравнивал его с часами приложения: при отстающих часах приложения только что записанное письмо было "из
// будущего" и ждало следующего запуска (план HO1, часть Д: три теста hdn-suppressions падали через раз).

const SYSTEM = { type: 'system', job: 'outbox.dispatch' } as const;
const LAG_MS = 250;
let provider: MemoryEmailProvider;
let f: Fixture;

beforeEach(async () => {
  provider = createMemoryEmailProvider();
  f = await seedTwoOrgs();
  // Письмо уходит только на подтверждённый адрес.
  await pools.root.query(`update auth."user" set email = $2, "emailVerified" = true where id = $1`, [f.aUser.userId, `clock-${Date.now().toString(36)}@clock.test`]);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const reply = (): OutboxItem => ({
  channel: 'email',
  recipient: { kind: 'user', userId: f.aUser.userId },
  template: 'ticket_reply',
  payload: { template: 'ticket_reply', number: f.tickets.aOrg.number, title: f.tickets.aOrg.title, url: `/tickets/${f.tickets.aOrg.number}`, body: 'Ответ' },
  ticketId: f.tickets.aOrg.ticketId,
  locale: 'ru',
});
const row = (id: string) => pools.root.query(`select status, next_attempt_on from hdn_outbox where outbox_id = $1`, [id]).then((r) => r.rows[0]);

test('часы приложения отстают от базы: только что записанное письмо уходит этим же запуском', async () => {
  const id = await withActor(f.l1.actor, (tx) => enqueueTx(tx, reply()));
  const real = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => real() - LAG_MS);
  const lagged = new Date(Date.now());
  // Срок попытки по часам базы позже "сейчас" по отстающим часам приложения.
  expect(new Date((await row(id)).next_attempt_on).getTime()).toBeGreaterThan(lagged.getTime());
  const result = await dispatchOutbox(SYSTEM, lagged, provider);
  expect(result.sent).toBe(1);
  expect((await row(id)).status).toBe('sent');
});

test('строка со сроком попытки в будущем по часам базы не берётся', async () => {
  const id = await withActor(f.l1.actor, (tx) => enqueueTx(tx, reply()));
  await pools.root.query(`update hdn_outbox set next_attempt_on = clock_timestamp() + interval '5 minutes' where outbox_id = $1`, [id]);
  const result = await dispatchOutbox(SYSTEM, new Date(), provider);
  expect(result.sent).toBe(0);
  expect((await row(id)).status).toBe('queued');
});
