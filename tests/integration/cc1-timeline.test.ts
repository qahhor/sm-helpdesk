import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { linkOrgBilling, orgClientTasks } from '@/modules/hdu/api';
import { MemoryBilling, MemoryTasks, setBillingForTests, setTasksForTests } from '@/modules/hdu/billing';
import { orgTimeline } from '@/modules/hdh/api/timeline';
import { confirmCallPerson } from '@/modules/hdh/api/timeline-identity';
import { personCard } from '@/modules/hdh/api/history';
import { confirmedParticipant, contactCallChecks } from '@/modules/hdh/api/contact-calls';
import { setStatus } from '@/modules/hdt/api/agent';
import { contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { staffCtx, staffWithRole } from './helpers/auth';
import { channelAccount, seedCall, seedChannelTicket } from './helpers/history';
import { asActor, pools } from './helpers/db';
import { setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';

test('П06, П09, П11. Звонок, перенос обещания при сбое Smartup, ограничения роли и пилота', async ({ onTestFinished }) => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  const orgId = f.orgA.orgId;
  await setPilotOrg(admin, { orgId, pilot: true });
  await setSetting('cc1.enabled', true);
  const ticketId = f.tickets.aOrg.ticketId;
  const person = f.aUser.userId;
  const callId = await seedCall({
    accountId: await channelAccount('pbx'),
    number: '+998901110301',
    userId: person,
    orgId,
    ticketId,
  });
  await pools.root.query('update hdh_calls set staff_user_id=$1 where call_id=$2', [f.care.userId, callId]);
  const { id } = await contactCommand(
    care,
    {
      kind: 'start',
      commandId: randomUUID(),
      orgId,
      channel: 'phone',
      goal: 'help',
      ticketId,
      callId,
    },
    (await contactCallChecks(care)).answered,
  );
  expect(await confirmedParticipant(care, { orgId, callId })).toBeNull();
  const saved = await contactCommand(care, {
    kind: 'save', orgId, id, version: 1, checked: ['hello', 'purpose'], path: ['yes'], commandId: randomUUID(),
  });
  const ref = { ...saved, orgId, commandId: randomUUID() };
  await expect(contactCommand(care, { ...ref, kind: 'insert', locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(contactCommand(care, { ...ref, kind: 'finish', outcome: 'resolved', summary: 'Готово' }))
    .rejects.toMatchObject({ code: 'invalid_input' });
  await expect(setStatus(admin, { number: f.tickets.aOrg.number, to: 'resolved', resolution: 'solved' }, { byMacro: true }))
    .rejects.toMatchObject({ code: 'contact_incomplete' });
  const due = new Date(Date.now() + 86400000);
  await contactCommand(care, {
    kind: 'finish',
    commandId: randomUUID(),
    orgId,
    id,
    version: saved.version,
    outcome: 'callback',
    summary: 'Перезвонить',
    reason: 'По просьбе клиента',
    promise: 'Связаться завтра',
    due: due.toISOString(),
  });
  const page = await orgTimeline(care, orgId, { person });
  const promise = page!.rows.find((r) => r.kind === 'promise')!;
  expect(promise.due).toEqual(due);
  expect(page!.rows.filter((r) => r.kind === 'call' || r.kind === 'contact')).toMatchObject([
    { kind: 'call', id: callId, contactId: id, taskId: promise.id, number: f.tickets.aOrg.number },
  ]);
  const selected = await orgTimeline(care, orgId, { channel: 'phone', outcome: 'callback', owner: f.care.userId, kind: 'call' });
  expect(selected!.rows.map((r) => r.id)).toEqual([callId]);
  const later = new Date(+due + 86400000);
  const billing = new MemoryBilling();
  const tasks = new MemoryTasks();
  const instanceId = 4_000_000 + Math.floor(Math.random() * 1e9);
  billing.add({ instanceId, name: 'Учебная установка', clientPersonId: 77 });
  setBillingForTests(billing);
  setTasksForTests(tasks);
  onTestFinished(() => {
    setBillingForTests(null);
    setTasksForTests(null);
  });
  await linkOrgBilling(care, { orgId, instanceId });
  tasks.failWith = 'unavailable';
  await pools.root.query('update hdt_contact_tasks set reminded_on=now(), warned_on=now() where task_id=$1', [promise.id]);
  const task = { id: promise.id, orgId };
  const [external] = await Promise.all([
    orgClientTasks(care, orgId, new Date()),
    contactCommand(care, {
      ...task,
      commandId: randomUUID(),
      kind: 'reschedule',
      version: 1,
      due: later.toISOString(),
      reason: 'Перенос по просьбе клиента',
    }),
  ]);
  expect(external).toEqual({ state: 'unavailable' });
  expect((await contactBoard(care, { taskId: promise.id })).tasks).toMatchObject([
    { taskId: promise.id, dueOn: later, initialDueOn: due },
  ]);
  const updated = (await orgTimeline(care, orgId, { kind: 'promise' }))!.rows;
  expect(updated.find((r) => r.id === promise.id)).toMatchObject({ due: later, initialDue: due });
  const reminders = await pools.root.query('select reminded_on,warned_on from hdt_contact_tasks where task_id=$1', [promise.id]);
  expect(reminders.rows[0]).toEqual({ reminded_on: null, warned_on: null });
  await contactCommand(care, { ...task, commandId: randomUUID(), kind: 'cancel', version: 2, reason: 'Вопрос снят' });
  const changes = (await orgTimeline(care, orgId, { person }))!.rows.filter((r) => r.taskId === promise.id);
  expect(changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'promise', due: later, initialDue: due, status: 'cancelled' }),
      expect.objectContaining({ kind: 'reschedule', due: later, reason: 'Перенос по просьбе клиента' }),
      expect.objectContaining({ kind: 'cancel', reason: 'Вопрос снят', owner: f.care.userId }),
    ]),
  );
  const product = await orgTimeline(staffCtx(await staffWithRole('product')), orgId, {});
  expect(product!.rows.every((r) => r.kind === 'ticket')).toBe(true);
  await setSetting('cc1.enabled', false);
  const disabled = await orgTimeline(care, orgId, {});
  expect(JSON.stringify(disabled)).not.toContain(id);
  expect(JSON.stringify(disabled)).not.toContain(promise.id);
});

test('КЛ-02, КЛ-03. Курсор при совпадении времени, изоляция человека и даты', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.l1);
  const orgId = f.orgA.orgId;
  const person = f.aUser.userId;
  const seed = { accountId: await channelAccount('pbx'), number: '+998901110304', userId: person, orgId };
  const foreign = await seedCall({ ...seed, orgId: f.orgB.orgId });
  const ids = [];
  const tickets = [];
  for (let i = 0; i < 25; i++) {
    ids.push(await seedCall(seed));
    tickets.push((await seedChannelTicket({ orgId, authorId: person, title: 'Обращение ' + i, source: 'email' })).ticketId);
  }
  const all = [];
  let before: string | undefined;
  do {
    const page = await orgTimeline(ctx, orgId, { person, before });
    all.push(...page!.rows.map((r) => r.id));
    before = page!.next;
  } while (before && all.length < 100);
  expect(new Set(all).size).toBe(all.length);
  expect(all).toEqual(expect.arrayContaining([...ids, ...tickets]));
  await pools.root.query("update hdh_calls set started_on='2026-01-01 00:00:00.000501+00' where org_id=$1", [orgId]);
  const query = { kind: 'call', person, from: '2026-01-01', to: '2026-01-01' };
  const first = await orgTimeline(ctx, orgId, query);
  expect(first!.rows).toHaveLength(20);
  const next = await orgTimeline(ctx, orgId, { ...query, before: first!.next });
  expect([...first!.rows, ...next!.rows].map((r) => r.id)).toEqual(ids.sort().reverse());
  expect(next!.next).toBeUndefined();
  expect((await orgTimeline(ctx, orgId, { ...query, from: '2025-12-31', to: '2025-12-31' }))!.rows).toEqual([]);
  expect(await orgTimeline(ctx, orgId, { person: f.bUser.userId })).toBeNull();
  expect(await orgTimeline(ctx, orgId, { before: 'bad' })).toBeNull();
  // Первая страница без фильтра читает ограниченный набор. Вся группа на границе времени должна участвовать в сортировке.
  await pools.root.query("update hdh_calls set started_on=now()+interval '1 hour' where org_id=$1",[orgId]);
  const initial = (await orgTimeline(ctx, orgId, {}))!;
  const rest = (await orgTimeline(ctx, orgId, {before:initial.next}))!;
  expect([...initial.rows,...rest.rows].filter(r=>r.kind==='call').map(r=>r.id)).toEqual(ids);
  const card = await personCard(ctx, { orgId, userId: person });
  expect(JSON.stringify(card)).not.toContain(foreign);
});

test('П10. Подтверждение относится к одному звонку, не связывает номер целиком и сохраняет автора исправления', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  const orgId = f.orgA.orgId;
  await setPilotOrg(staffCtx(f.adminStaff), { orgId, pilot: true });
  await setSetting('cc1.enabled', true);
  const seed = { accountId: await channelAccount('pbx'), number: '+998901110305' };
  const callId = await seedCall({ ...seed, ticketId: f.tickets.aOrg.ticketId });
  const other = await seedCall({ ...seed, orgId, userId: f.aUser.userId });
  const foreign = await seedCall({ ...seed, orgId: f.orgB.orgId, userId: f.bUser.userId });
  const page = await orgTimeline(care, orgId, { kind: 'call' });
  expect(page!.rows.find((r) => r.id === callId)!.person).toBeNull();
  expect(page!.rows.map((r) => r.id)).not.toContain(foreign);
  const token = page!.rows.find((r) => r.id === callId)!.revision;
  const change = { orgId, callId, revision: token, person: f.aUser.userId, basis: 'ticket' };
  expect(
    (await asActor(pools.app, f.aUser.actor, (db) => db.query('select user_id from hdh_calls where call_id=$1', [callId]))).rows,
  ).toEqual([]);
  for (const [actor, id] of [
    [f.l1.actor, callId],
    [f.care.actor, foreign],
  ] as const) {
    await expect(
      asActor(pools.app, actor, (db) =>
        db.query('update hdh_calls set identity_checked_on=now(), user_id=$1, org_id=$2 where call_id=$3', [
          change.person,
          orgId,
          id,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  }
  await expect(confirmCallPerson(staffCtx(f.l1), change)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(confirmCallPerson({ ...care, freshAuthAt: new Date(0) }, change)).rejects.toMatchObject({ code: 'stale_session' });
  await expect(confirmCallPerson(care, { ...change, person: f.bUser.userId })).rejects.toMatchObject({ code: 'not_found' });
  expect(await confirmedParticipant(care, { orgId, callId })).toBeNull();
  await confirmCallPerson(care, change);
  expect(await confirmedParticipant(care, { orgId, callId })).toBe(change.person);
  expect(await confirmedParticipant(care, { orgId: f.orgB.orgId, callId })).toBeNull();
  const old = { kind: 'call', person: change.person };
  const row = (await orgTimeline(care, orgId, old))!.rows.find((r) => r.id === callId)!;
  expect(row.confirmed).toBe(true);
  await confirmCallPerson(care, { ...change, revision: row.revision, person: f.aAdmin.userId, basis: 'conversation' });
  expect(await confirmedParticipant(care, { orgId, callId })).toBe(f.aAdmin.userId);
  await expect(confirmCallPerson(care, change)).rejects.toMatchObject({ code: 'already_bound' });
  expect((await orgTimeline(care, orgId, old))!.rows.map((r) => r.id)).toEqual([other]);
  expect((await personCard(care, { orgId, userId: change.person }))!.calls!.map((r) => r.callId)).toEqual([other]);
  const log = await pools.root.query(
    "select actor_id, diff from hdc_audit_log where org_id=$1 and diff->>'callId'=$2 order by created_on",
    [orgId, callId],
  );
  expect(log.rows).toHaveLength(2);
  expect(log.rows[1]).toMatchObject({ actor_id: f.care.userId, diff: { previous: change.person, person: f.aAdmin.userId } });
  expect(JSON.stringify(log.rows)).not.toContain(seed.number);
  await setSetting('cc1.enabled', false);
  await expect(confirmCallPerson(care, change)).rejects.toMatchObject({ code: 'forbidden' });
});
