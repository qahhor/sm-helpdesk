import { randomUUID } from 'node:crypto';
import { setStaffExtension } from '@/modules/hdh/api/calls';
import { MemoryPbx, setPbxForTests } from '@/modules/hdh/testing';
import { expect, test } from 'vitest';
import { contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { changeCampaign, previewCampaign, runDailyCampaigns } from '@/modules/hdt/api/contact-campaigns';
import { contactReport, exportContacts } from '@/modules/hdt/api/contact-report';
import { contactCallChecks, incomingContactsTx } from '@/modules/hdh/api/contact-calls';
import { dialForTask } from '@/modules/hdt/api/contact-dial';
import { runContactDue } from '@/modules/hdt/api/contact-due';
import { callEndedTx } from '@/modules/hdh/api/contact-calls';
import { staffCtx, staffWithRole } from './helpers/auth';
import { channelAccount } from './helpers/history';
import { channelsPerTest } from './helpers/channels';
import { deliverPbx, pbxAccount, nowS, setSetting } from './helpers/recordings';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();
const day = 86400000;
async function setup(size = 1) {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff),
    care = staffCtx(f.care);
  const { rows } = await pools.root.query<{ org_id: string }>(
    `insert into hdu_organizations(server_id,external_company_id,name, category)
 select server_id,'acc-'||n,'Учебная '||n,'A' from hdu_organizations cross join generate_series(1,$2::int) n
 where org_id=$1 returning org_id`,
    [f.orgA.orgId, size],
  );
  const ids = rows.map((r) => r.org_id);
  await setSetting('cc1.enabled', true);
  await setSetting('cc1.org_ids', ids);
  const plan = {
    mode: 'manual',
    goal: 'check',
    name: 'Учебная',
    distribution: 'equal',
    limit: 10,
    ids,
    team: [care.actor.userId],
    due: new Date(Date.now() + 60 * day).toISOString(),
  };
  return { admin, care, ids, orgId: ids[0]!, plan };
}

test('П14. Двенадцать заданий поровну, конкурентный захват и возврат без сдвига срока', async () => {
  const { admin, care, plan, ids } = await setup(13);
  const b = staffCtx(await staffWithRole('care')),
    c = staffCtx(await staffWithRole('care'));
  const team = [care.actor.userId, b.actor.userId, c.actor.userId];
  const launch = async (chosen: string[], distribution: string) => {
    const draft = await previewCampaign(admin, { ...plan, ids: chosen, team, distribution });
    await changeCampaign(admin, { kind: 'launch', version: 1, id: draft.id });
    return (await contactBoard(admin, { campaignId: draft.id })).tasks;
  };
  const batch = await launch(ids.slice(0, 12), 'equal');
  expect(team.map((id) => batch.filter((t) => t.ownerId === id).length)).toEqual([4, 4, 4]);
  const task = (await launch(ids.slice(12), 'manual'))[0]!;
  const period = { from: plan.due.slice(0, 10), to: new Date(Date.parse(plan.due) + day).toISOString().slice(0, 10) };
  const report = await contactReport(admin, period);
  expect(report.operations).toMatchObject({ organizations: 13, contacted: 0, reachOrganizations: 0 });
  const take = (ctx: typeof care) =>
    contactCommand(ctx, { kind: 'claim', id: task.taskId, orgId: task.orgId, version: task.version, commandId: randomUUID() });
  const results = await Promise.allSettled([take(b), take(c)]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const owner = results[0]!.status === 'fulfilled' ? b : c;
  const read = async () => (await contactBoard(admin, { taskId: task.taskId })).tasks[0]!;
  expect((await read()).ownerId).toBe(owner.actor.userId);
  await pools.root.query("update hdu_staff set state='passive' where user_id=$1", [owner.actor.userId]);
  await runContactDue({ type: 'system', job: 'care.due' }, new Date(), callEndedTx);
  expect(await read()).toMatchObject({ ownerId: null, initialDueOn: task.initialDueOn, dueOn: task.dueOn });
});

test('П16, П30. Остановка запрещает новый захват и ручной старт, текущий разговор можно оформить', async () => {
  const { admin, care, ids, plan } = await setup(3);
  const draft = await previewCampaign(admin, { ...plan, limit: 2 });
  const cmd = { id: draft.id, version: 1, kind: 'launch' };
  await changeCampaign(admin, cmd);
  const tasks = (await contactBoard(admin, { campaignId: draft.id })).tasks;
  const start = (id: string) =>
    contactCommand(care, {
      kind: 'start',
      orgId: id,
      taskId: tasks.find((t) => t.orgId === id)!.taskId,
      channel: 'phone',
      goal: 'check',
      commandId: randomUUID(),
    });
  const active = await start(ids[0]!);
  const free = tasks.find((t) => !t.ownerId)!;
  const claim = { kind: 'claim', orgId: free.orgId, id: free.taskId, commandId: randomUUID(), version: 1 };
  await setSetting('cc1.campaigns', false);
  await expect(contactCommand(care, claim)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(start(ids[1]!)).rejects.toMatchObject({ code: 'forbidden' });
  const queue = async () => (await contactBoard(care, { campaignId: draft.id })).tasks;
  expect((await queue()).find((t) => t.orgId === ids[1])?.campaignPaused).toBe(true);
  await changeCampaign(admin, { ...cmd, version: 2, kind: 'pause' });
  await setSetting('cc1.campaigns', true);
  await expect(start(ids[1]!)).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await queue()).find((t) => t.orgId === ids[1])?.campaignPaused).toBe(true);
  await changeCampaign(admin, { ...cmd, version: 3, kind: 'cancel' });
  const finish = {
    ...active,
    orgId: ids[0],
    kind: 'finish',
    commandId: randomUUID(),
    outcome: 'callback',
    promise: 'Вернуться',
    reason: 'По просьбе',
    summary: 'Договорились',
    due: plan.due,
  };
  await contactCommand(care, finish);
  await expect(contactCommand(care, finish)).resolves.toMatchObject({ id: active.id });
  const rest = (await contactBoard(admin, { campaignId: draft.id })).tasks;
  expect(rest).toHaveLength(1);
  expect(rest[0]).toMatchObject({ status: 'scheduled', ownerId: care.actor.userId, contactId: active.id, campaignPaused: false });
  await setSetting('cc1.campaigns', false);
  await setSetting('cc1.dial', true);
  const task = rest[0]!;
  const order = { orgId: task.orgId, taskId: task.taskId, version: task.version, commandId: randomUUID() };
  let sends = 0;
  const adapter = { prepare: async () => async () => ({ ok: ++sends === 1 }) };
  await expect(dialForTask(care, order, adapter)).rejects.toMatchObject({ code: 'invalid_input' });
  await pools.root.query("update hdt_contact_tasks set due_on=now()-interval '1 second' where task_id=$1", [task.taskId]);
  expect(await dialForTask(care, order, adapter)).toBe('accepted');
  expect(await dialForTask(care, order, adapter)).toBe('reserved');
  expect(sends).toBe(1);
});

test('П16. После отмены кампании руководитель передаёт обещание до срока без разрешения раннего набора', async () => {
  const { admin, care, orgId, plan } = await setup();
  const draft = await previewCampaign(admin, { ...plan, team: [care.actor.userId, admin.actor.userId] });
  await changeCampaign(admin, { id: draft.id, version: 1, kind: 'launch' });
  const read = async () => (await contactBoard(admin, { campaignId: draft.id })).tasks[0]!;
  const task = await read();
  const [from, to] = task.ownerId === care.actor.userId ? [care, admin] : [admin, care];
  const start = { kind: 'start', orgId, taskId: task.taskId, channel: 'phone', goal: 'check', commandId: randomUUID() };
  const active = await contactCommand(from, start);
  const due = new Date(Date.now() + day).toISOString();
  await contactCommand(from, {
    ...active, orgId, kind: 'finish', commandId: randomUUID(), outcome: 'callback',
    promise: 'Обсудить результат', reason: 'Уточнить', summary: 'Позже', due,
  });
  await changeCampaign(admin, { id: draft.id, version: 2, kind: 'cancel' });
  await setSetting('cc1.campaigns', false);
  const pending = await read();
  await contactCommand(admin, {
    orgId, id: task.taskId, version: pending.version, commandId: randomUUID(), kind: 'assign', ownerId: to.actor.userId,
  });
  expect(await read()).toMatchObject({
    ownerId: to.actor.userId, dueOn: new Date(due), initialDueOn: task.initialDueOn,
    contactId: active.id, status: 'scheduled', campaignPaused: false,
  });
  await expect(contactCommand(to, { ...start, commandId: randomUUID() })).rejects.toMatchObject({ code: 'invalid_input' });
});

test.each(['pilot', 'staff', 'campaigns', 'dial'])('П03, П13, П30. Отзыв %s во время подготовки заказа', async (flag) => {
  const { admin, care, plan, orgId } = await setup();
  const draft = await previewCampaign(admin, plan);
  await changeCampaign(admin, { id: draft.id, version: 1, kind: 'launch' });
  const [task] = (await contactBoard(admin, { campaignId: draft.id })).tasks;
  const order = { orgId, taskId: task!.taskId, version: task!.version, commandId: randomUUID() };
  await setSetting('cc1.dial', true);
  let sends = 0;
  const adapter = {
    prepare: async () => {
      if (flag === 'pilot') await setSetting('cc1.org_ids', [randomUUID()]);
      else if (flag === 'staff') await pools.root.query("update hdu_staff set state='passive' where user_id=$1", [care.actor.userId]);
      else await setSetting('cc1.' + flag, false);
      return async () => ({ ok: ++sends === 1 });
    },
  };
  await expect(dialForTask(care, order, adapter)).rejects.toMatchObject({ code: 'forbidden' });
  expect(sends).toBe(0);
  const { rows } = await pools.root.query('select dial_id,version from hdt_contact_tasks where task_id=$1', [order.taskId]);
  expect(rows).toEqual([{ dial_id: null, version: order.version }]);
});

test('П12. Входящие на границах 29, 30 и 31 суток, короткая история и повторный расчёт', async () => {
  const { admin, ids, plan } = await setup(4);
  const draft = await previewCampaign(admin, { ...plan, mode: 'silent', daily: true }, incomingContactsTx);
  await changeCampaign(admin, { id: draft.id, kind: 'launch', version: 1 }, incomingContactsTx);
  await runDailyCampaigns({ type: 'system', job: 'care.evaluate' }, new Date(Date.now() + 20 * day), incomingContactsTx);
  expect((await contactBoard(admin, { campaignId: draft.id })).tasks).toHaveLength(0);
  const now = new Date(Date.now() + 35 * day);
  const account = await channelAccount('pbx');
  for (const [index, days] of [29, 30, 31, 1].entries()) {
    await pools.root.query(
      `insert into hdh_calls(account_id,external_call_id,direction,org_id,status,started_on,ended_on)
 values($1,$2,'in',$3,'missed',$4,$4)`,
      [account, randomUUID(), ids[index], new Date(+now - days * day)],
    );
  }
  const run = () => runDailyCampaigns({ type: 'system', job: 'care.evaluate' }, now, incomingContactsTx);
  await run();
  await run();
  const tasks = (await contactBoard(admin, { campaignId: draft.id })).tasks;
  expect(tasks.map((t) => t.orgId)).toEqual([ids[2]]);
});

test('П27, П28. Пустой период, недоступная организация и выгрузка ограниченной роли', async () => {
  const { admin, care, orgId } = await setup();
  const period = { from: '2020-01-01', to: '2020-01-01', orgId };
  const report = await contactReport(admin, period);
  expect(report.totals).toMatchObject({ plan: null, reach: null, quality: null });
  expect((await exportContacts(admin, period)).split('\r\n')).toHaveLength(1);
  await expect(exportContacts(care, period)).rejects.toMatchObject({ code: 'forbidden' });
  await setSetting('cc1.org_ids', [randomUUID()]);
  await expect(exportContacts(admin, period)).rejects.toMatchObject({ code: 'not_found' });
});

test('П01, П17, П30. Дубликаты и обратный порядок АТС, восстановление после отключения и один контакт', async ({
  onTestFinished,
}) => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  const admin = staffCtx(f.adminStaff);
  const orgId = f.orgA.orgId;
  const account = await pbxAccount();
  await setSetting('cc1.org_ids', [orgId]);
  await setStaffExtension(admin, { userId: care.actor.userId, extension: '101' });
  await pools.root.query(
    `insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source)
     values ($1, 'phone', '+998901110301', '', 'linked', now(), 'staff')`,
    [f.aUser.userId],
  );
  const base = { uuid: randomUUID(), direction: 'inbound', caller: '998901110301', callee: '101' };
  const pbx = new MemoryPbx();
  pbx.known.add(base.uuid);
  setPbxForTests(pbx);
  onTestFinished(() => setPbxForTests(null));
  const t = nowS();
  const events = [
    { ...base, event: 'call-end', date: t, call_duration: '60', dialog_duration: '50' },
    { ...base, event: 'call-answered', date: t - 50 },
    { ...base, event: 'call-start', date: t - 60 },
  ];
  await setSetting('cc1.enabled', false);
  for (const ev of events) await deliverPbx(account, ev);
  await setSetting('cc1.enabled', true);
  for (const ev of events.toReversed()) await deliverPbx(account, ev);
  const { rows } = await pools.root.query(
    'select call_id,org_id,user_id,staff_user_id,status,started_on,answered_on,ended_on from hdh_calls where external_call_id=$1',
    [base.uuid],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    status: 'ended',
    org_id: orgId,
    user_id: f.aUser.userId,
    staff_user_id: care.actor.userId,
    ended_on: new Date(t * 1000),
    started_on: new Date((t - 60) * 1000),
    answered_on: new Date((t - 50) * 1000),
  });
  const callId = rows[0].call_id;
  await setStaffExtension(admin, { userId: f.l1.userId, extension: '102' });
  await deliverPbx(account, { ...base, event: 'call-answered', callee: '102', date: t - 55 });
  expect((await pools.root.query('select status,staff_user_id from hdh_calls where call_id=$1', [callId])).rows)
    .toEqual([{ status: 'ended', staff_user_id: care.actor.userId }]);
  const checks = await contactCallChecks(care);
  const key = randomUUID();
  const start = (commandId = key) =>
    contactCommand(care, { kind: 'start', orgId, channel: 'phone', goal: 'check', callId, commandId }, checks.answered);
  const ref = await start();
  expect(await start()).toEqual(ref);
  await expect(start(randomUUID())).rejects.toMatchObject({ code: 'already_taken' });
  await contactCommand(care, {
    kind: 'finish',
    ...ref,
    orgId,
    commandId: randomUUID(),
    outcome: 'refused',
    summary: 'Отказ',
    reason: 'Не нужно',
  });
  for (const ev of events) await deliverPbx(account, ev);
  const board = await contactBoard(admin, { orgId, callId });
  expect(board.contacts).toHaveLength(1);
  expect(board.contacts[0]).toMatchObject({ status: 'closed', outcome: 'refused' });
});

test('П07, П15, П27. Открытый исходящий входит в знаменатель, недозвон переносит задачу один раз', async () => {
  const { admin, care, orgId, plan } = await setup();
  const task = await contactCommand(admin, {
    kind: 'create',
    orgId,
    commandId: randomUUID(),
    ownerId: care.actor.userId,
    goal: 'check',
    note: 'Повтор',
    due: plan.due,
  });
  const contact = await contactCommand(care, {
    kind: 'start',
    orgId,
    commandId: randomUUID(),
    channel: 'phone',
    goal: 'check',
    taskId: task.id,
  });
  const report = () =>
    contactReport(admin, {
      orgId,
      from: new Date(Date.now() - day).toISOString().slice(0, 10),
      to: new Date(Date.now() + day).toISOString().slice(0, 10),
    });
  // Ручное открытие формы ещё не подтверждает набор. Начатый звонок с событием АТС уже входит в период.
  const account = await channelAccount('pbx');
  const call = await pools.root.query(
    `insert into hdh_calls(account_id,external_call_id,direction,org_id,status,started_on,answered_on,staff_user_id)
 values($1,$2,'out',$3,'answered',now()-interval '1 minute',now(),$4) returning call_id`,
    [account, randomUUID(), orgId, care.actor.userId],
  );
  const checks = await contactCallChecks(care);
  await contactCommand(
    care,
    { kind: 'start', orgId, commandId: randomUUID(), channel: 'phone', goal: 'check', callId: call.rows[0].call_id },
    checks.answered,
  );
  expect((await report()).calls.map((c) => c.verified)).toEqual([true]);
  const finish = {
    kind: 'finish',
    ...contact,
    orgId,
    commandId: randomUUID(),
    outcome: 'missed',
    reason: 'Не ответил',
    summary: 'Недозвон',
  };
  const before = Date.now();
  await contactCommand(care, finish);
  await contactCommand(care, finish);
  const next = (await contactBoard(care, { taskId: task.id })).tasks[0]!;
  expect(next).toMatchObject({ attempts: 1, status: 'scheduled', initialDueOn: new Date(plan.due) });
  expect(+next.dueOn).toBeGreaterThanOrEqual(before + day);
  expect((await report()).calls).toHaveLength(2);
});

test('П27. Контроль ОТ-03 в отчёте и CSV, соседние дни и фильтр сотрудника', async () => {
  const { admin, care, orgId } = await setup();
  const ownerId = care.actor.userId;
  const midnight = '2026-02-01T00:00:00+05:00';
  const params = [orgId, ownerId, midnight];
  await pools.root.query(
    `insert into hdt_contact_tasks(org_id, owner_id, goal, note, status, version, initial_due_on, due_on, attempts, finished_on)
     select $1, $2, 'check', 'Учебная', case when n <= 7 then 'done' when n = 8 then 'cancelled' else 'ready' end,
       1, due, due, 0, case when n <= 6 then due when n <= 8 then due + interval '1 second' end
     from generate_series(1,11) n, lateral (select $3::timestamptz + (n-1)*interval '144 minutes' as due) d`,
    params,
  );
  await pools.root.query(
    `insert into hdt_contacts(org_id, owner_id, channel, goal, status, version, script, answers, outcome, started_on, ended_on)
     select $1, $2::uuid, 'phone', 'check', 'closed', 1, '{}',
       jsonb_build_object('participants', jsonb_build_array($2::uuid), 'marks', '{}'::jsonb, 'path', '[]'::jsonb,
         'direction','out','checked', case when n <= 6 then '["identity"]'::jsonb else '[]'::jsonb end),
       case when n <= 6 then 'resolved' else 'wrong' end, started, started + interval '1 minute'
     from generate_series(1,13) n, lateral (select $3::timestamptz + (n-1)*interval '2 hours' as started) s`,
    params,
  );
  await pools.root.query(
    `insert into hdt_contact_reviews(org_id,contact_id,agent_id,reviewer_id,version,status,points,score,is_critical,evidence,advice)
     select org_id, contact_id, owner_id, $2, 1, v.status, '[]', v.score, n = 2, 'Учебная', 'Учебная'
     from (select *, row_number() over(order by started_on) as n from hdt_contacts where org_id=$1) c
     join (values (1,'published',80),(2,'final',0),(3,'disputed',60),(4,'insufficient',null)) v(i,status,score) on n=i`,
    [orgId, admin.actor.userId],
  );
  const filter = { orgId, ownerId, from: '2026-02-01', to: '2026-02-01' };
  const report = await contactReport(admin, filter);
  expect(report.totals).toMatchObject({
    plan: 60, onTime: 6, cancelled: 1, reach: 50, reached: 6, manual: 50, verified: null,
    quality: 40, graded: 2, disputed: 1, insufficient: 1,
  });
  expect(report.operations).toMatchObject({ pairs: 12, reviewCoverage: 16.7, critical: 1 });
  const next = await contactReport(admin, { ...filter, from: '2026-02-02', to: '2026-02-02' });
  expect(next.tasks).toHaveLength(1);
  expect(next.calls).toHaveLength(1);
  expect(next.totals).toMatchObject({ plan: 0, reach: 0, quality: null });
  const empty = await contactReport(admin, { ...filter, ownerId: admin.actor.userId });
  expect(empty.totals).toMatchObject({ plan: null, reach: null, quality: null });
  const rows = (await exportContacts(admin, filter)).split('\r\n').slice(1).map((line) => line.slice(1, -1).split('","'));
  expect(rows.every((r) => r[3] === ownerId)).toBe(true);
  const tasks = rows.filter(([kind]) => kind === 'task');
  expect(tasks).toHaveLength(10);
  expect(tasks.filter((r) => r[5] === 'done' && r[7] && r[7] <= r[4]!)).toHaveLength(6);
  const calls = rows.filter(([kind]) => kind === 'call');
  expect(calls).toHaveLength(12);
  expect(calls.filter((r) => r[6] === '1')).toHaveLength(6);
  expect(rows.filter((r) => r[0] === 'review' && ['published', 'final'].includes(r[5]!)).map((r) => r[6]).sort())
    .toEqual(['0', '80']);
});

test('П07, П22, П27. Обещание, исключения чек-листа и ошибка до набора в детализации', async () => {
  const { admin, care, orgId, plan } = await setup();
  const start = await contactCommand(care, { kind: 'start', orgId, channel: 'phone', goal: 'check', commandId: randomUUID() });
  const finish = {
    ...start,
    orgId,
    kind: 'finish',
    commandId: randomUUID(),
    outcome: 'callback',
    promise: 'Проверить',
    summary: 'Срок согласован',
    reason: 'Позже',
    due: plan.due,
    progress: { identityMethod: 'manual', checked: ['hello', 'history', 'purpose', 'identity'], path: [] },
  };
  await contactCommand(care, finish);
  const task = (await contactBoard(care, { id: start.id })).tasks[0]!;
  const due = new Date(+task.initialDueOn + day).toISOString();
  await contactCommand(care, {
    kind: 'reschedule',
    orgId,
    id: task.taskId,
    version: task.version,
    due,
    commandId: randomUUID(),
    reason: 'Сдвиг',
  });
  const other = await contactCommand(admin, {
    kind: 'create',
    orgId,
    ownerId: care.actor.userId,
    goal: 'help',
    commandId: randomUUID(),
    note: 'Ошибка',
    due,
  });
  await contactCommand(care, {
    kind: 'attempt',
    ...other,
    orgId,
    commandId: randomUUID(),
    outcome: 'failed',
    reason: 'АТС выключена',
  });
  const filter = {
    orgId,
    ownerId: care.actor.userId,
    from: new Date(Date.now() - day).toISOString().slice(0, 10),
    to: new Date(Date.now() + 65 * day).toISOString().slice(0, 10),
  };
  const report = await contactReport(admin, filter);
  expect(report.calls).toHaveLength(0);
  expect(report.exceptions.map((x) => x.id)).toEqual([other.id]);
  expect(report.operations).toMatchObject({ rescheduled: 1, promises: 1, opening: 100, closing: 0, reviewCoverage: 0, pairs: 1 });
  // Соседние отчётные дни по времени Ташкента. Перенос не создаёт второго обещания.
  const dayOf = (date: Date) => new Date(+date + 5 * 3600000).toISOString().slice(0, 10);
  const original = dayOf(task.initialDueOn);
  const next = dayOf(new Date(due));
  const before = await contactReport(admin, { ...filter, from: original, to: original });
  const after = await contactReport(admin, { ...filter, from: next, to: next });
  expect(before.operations).toMatchObject({ promises: 1, rescheduled: 1 });
  expect(before.promises[0]).toMatchObject({ taskId: task.taskId, due: task.initialDueOn, current: new Date(due) });
  expect(after.operations).toMatchObject({ promises: 0, rescheduled: 0, kept: null });
  const csv = await exportContacts(admin, filter);
  expect(csv).toContain('"failed"');
  const failed = csv.split('\r\n').find((line) => line.startsWith('"exception"'))!.slice(1, -1).split('","');
  expect(failed[1]).toBe(other.id);
  expect(failed[3]).toBe(care.actor.userId);
  expect(failed[8]).toEqual(report.exceptions[0]!.eventId);
  expect(csv).toContain('"checklist"');
  expect(csv).not.toContain('Срок согласован');
});

test('П14. Два одновременных запуска не превышают общий лимит одного сотрудника', async () => {
  const { admin, care, ids, plan } = await setup(2);
  const drafts = await Promise.all(ids.map((id) => previewCampaign(admin, { ...plan, ids: [id], limit: 1 })));
  await Promise.all(drafts.map(({ id }) => changeCampaign(admin, { id, version: 1, kind: 'launch' })));
  const tasks = (await contactBoard(admin, {})).tasks;
  expect(tasks).toHaveLength(2);
  expect(tasks.filter((t) => t.ownerId === care.actor.userId)).toHaveLength(1);
  expect(tasks.filter((t) => t.ownerId === null)).toHaveLength(1);
});
