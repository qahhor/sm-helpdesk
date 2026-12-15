import { afterEach, beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { listSuppressions, removeSuppression } from '@/modules/hdn/api/mail-settings';
import { dispatchOutbox, enqueueTx, type OutboxItem, recordDelivery } from '@/modules/hdn/api/outbox';
import { createMemoryEmailProvider, type MemoryEmailProvider } from '@/modules/hdn/testing';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Адреса, которые не принимают письма (план HDN1, часть Е; решение 0562). Постоянная недоставка и жалоба ставят адрес
// в список, временная нет. Письмо на адрес из списка не уходит поставщику и видно в "Ошибках доставки" с причиной.
// Снимает адрес администратор со свежим входом, с записью в журнале.

const SYSTEM = { type: 'system', job: 'outbox.dispatch' } as const;
const WEBHOOK = { type: 'system', job: 'email.webhook' } as const;
// Свой адрес файла: строка списка не должна останавливать письма других файлов тестов.
const ADDRESS = `sup-${Date.now().toString(36)}@suppress.test`;
let provider: MemoryEmailProvider;
let f: Fixture;

beforeEach(async () => {
  provider = createMemoryEmailProvider();
  f = await seedTwoOrgs();
  await pools.root.query(`update auth."user" set email = $2, "emailVerified" = true where id = $1`, [f.aUser.userId, ADDRESS]);
  await pools.root.query(`delete from hdn_suppressions where address like '%@suppress.test'`);
});
// Адрес из списка остановил бы письма других файлов тестов на тот же адрес: строки убираются после каждого теста.
afterEach(async () => {
  provider.failSends(null);
  await pools.root.query(`delete from hdn_suppressions where address like '%@suppress.test'`);
});

const reply = (): OutboxItem => ({
  channel: 'email',
  recipient: { kind: 'user', userId: f.aUser.userId },
  template: 'ticket_reply',
  payload: { template: 'ticket_reply', number: f.tickets.aOrg.number, title: f.tickets.aOrg.title, url: `/tickets/${f.tickets.aOrg.number}`, body: 'Ответ' },
  ticketId: f.tickets.aOrg.ticketId,
  locale: 'ru',
});
const send = async () => {
  const id = await withActor(f.l1.actor, (tx) => enqueueTx(tx, reply()));
  await dispatchOutbox(SYSTEM, new Date(), provider);
  return id;
};
const row = (id: string) => pools.root.query(`select status, last_error, sent_on from hdn_outbox where outbox_id = $1`, [id]).then((r) => r.rows[0]);
const listed = () => pools.root.query(`select address, reason, detail from hdn_suppressions where address like '%@suppress.test'`).then((r) => r.rows);

test('временная недоставка адрес не ставит, постоянная ставит, следующее письмо не уходит', async () => {
  const first = await send();
  await recordDelivery(WEBHOOK, { kind: 'delivery', emailId: `memory-${first}`, status: 'bounced', reason: 'Mailbox full', permanent: false });
  expect(await listed()).toEqual([]);
  await recordDelivery(WEBHOOK, { kind: 'delivery', emailId: `memory-${first}`, status: 'bounced', reason: `No such user ${ADDRESS}`, permanent: true });
  expect(await listed()).toEqual([{ address: ADDRESS, reason: 'bounce', detail: `No such user ${ADDRESS}` }]);

  provider.sent.length = 0;
  const second = await send();
  expect(provider.sent).toEqual([]);
  expect(await row(second)).toMatchObject({ status: 'failed', last_error: 'suppressed', sent_on: null });
  // Сотрудник видит у сообщения отметку "письмо не доставлено", сигнал о сбое отправки портала не растёт.
  const { outboxFailedSince } = await import('@/modules/hdn/api/ops');
  expect(await outboxFailedSince(SYSTEM, new Date(Date.now() - 60_000))).toBe(0);
});

test('жалоба ставит адрес в список, повторное событие обновляет причину', async () => {
  const first = await send();
  await recordDelivery(WEBHOOK, { kind: 'delivery', emailId: `memory-${first}`, status: 'bounced', reason: 'gone', permanent: true });
  await recordDelivery(WEBHOOK, { kind: 'delivery', emailId: `memory-${first}`, status: 'complained', reason: null });
  expect(await listed()).toEqual([{ address: ADDRESS, reason: 'complaint', detail: null }]);
});

test('администратор видит список и снимает адрес только со свежим входом, с записью в журнале', async () => {
  const first = await send();
  await recordDelivery(WEBHOOK, { kind: 'delivery', emailId: `memory-${first}`, status: 'complained', reason: null });
  const admin = staffCtx(f.adminStaff);
  expect((await listSuppressions(admin)).map((s) => [s.address, s.reason])).toContainEqual([ADDRESS, 'complaint']);
  await expect(listSuppressions(staffCtx(f.l1))).rejects.toMatchObject({ code: 'forbidden' });
  await expect(removeSuppression({ ...admin, freshAuthAt: new Date(Date.now() - 3_600_000) }, ADDRESS)).rejects.toMatchObject({ code: 'stale_session' });
  await expect(removeSuppression(staffCtx(f.l1), ADDRESS)).rejects.toMatchObject({ code: 'forbidden' });
  await removeSuppression(admin, ADDRESS.toUpperCase());
  expect(await listed()).toEqual([]);
  const audit = (await pools.root.query(`select object_type, object_id, diff from hdc_audit_log where action = 'sender.suppression_removed'`)).rows;
  expect(audit).toEqual([{ object_type: 'sender', object_id: ADDRESS, diff: { reason: 'complaint' } }]);
  // Письмо снова уходит.
  provider.sent.length = 0;
  await send();
  expect(provider.sent).toHaveLength(1);
});

test('клиент список не читает и не пишет, сотрудник не ставит адрес сам', async () => {
  await pools.root.query(`insert into hdn_suppressions (address, reason) values ('x@suppress.test', 'bounce')`);
  expect(await asActor(pools.app, f.aUser.actor, (c) => c.query(`select count(*)::int as n from hdn_suppressions`).then((r) => r.rows[0].n))).toBe(0);
  await expect(asActor(pools.app, f.l1.actor, (c) => c.query(`insert into hdn_suppressions (address, reason) values ('y@suppress.test', 'bounce')`))).rejects.toThrow();
  await expect(asActor(pools.app, f.aUser.actor, (c) => c.query(`delete from hdn_suppressions`))).resolves.toMatchObject({ rowCount: 0 });
});
