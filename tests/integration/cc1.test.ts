import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { takeTicket, setStatus } from '@/modules/hdt/api/agent';
import { runContactDue } from '@/modules/hdt/api/contact-due';
import { callEndedTx } from '@/modules/hdh/api/contact-calls';
import { taskCallAdapter } from '@/modules/hdh/api/calls';
import { dialForTask, recoverDial } from '@/modules/hdt/api/contact-dial';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { changeCampaign, previewCampaign } from '@/modules/hdt/api/contact-campaigns';
import { reviewContact } from '@/modules/hdt/api/contact-quality';
import { editScript, flowFor, goals } from '@/modules/hdr/api/contact-scripts';
import { staffCtx, staffWithRole } from './helpers/auth';
import { contactMessages } from '@/modules/hdt/api/contact-quality';
import { contactCallChecks, reconciliationCandidates, verifiedCallsTx } from '@/modules/hdh/api/contact-calls';
import { channelsPerTest } from './helpers/channels';
import { channelAccount, seedCall } from './helpers/history';
import { endedCallWithRecording, pbxAccount, setSetting } from './helpers/recordings';
import { MemoryPbx, setPbxForTests } from '@/modules/hdh/testing';
import { contactReport } from '@/modules/hdt/api/contact-report';
import { asActor, pools, system } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();

test('CC1 П18, П30. При потерянном ответе повтор набора не уходит в АТС, ответ связывает контакт', async () => {
  const { admin, care, orgId, f } = await setup();
  const task = await contactCommand(admin, {
    kind: 'create',
    orgId,
    goal: 'check',
    ownerId: care.actor.userId,
    personId: f.aUser.userId,
    note: 'Учебный вызов',
    commandId: randomUUID(),
    due: new Date(Date.now() + 3600000).toISOString(),
  });
  const order = { taskId: task.id, orgId, version: 1, commandId: randomUUID() };
  const pbx = new MemoryPbx();
  const domain = 'training.invalid';
  pbx.loseNextResponse = true;
  const input = { number: '+998901110301', extension: '311', requestId: order.commandId };
  const adapter = { prepare: async () => async () => pbx.originate(domain, input) };
  await expect(dialForTask(care, order, adapter)).rejects.toMatchObject({ code: 'forbidden' });
  await setSetting('cc1.dial', true);
  expect((await Promise.all([dialForTask(care, order, adapter), dialForTask(care, order, adapter)])).sort()).toEqual([
    'reserved',
    'uncertain',
  ]);
  await expect(dialForTask(care, { ...order, commandId: randomUUID() }, adapter)).rejects.toMatchObject({ code: 'changed' });
  expect(pbx.originated).toHaveLength(1);
  const unavailable = { prepare: async () => { throw new Error('АТС недоступна'); } };
  expect(await dialForTask(care, order, unavailable)).toBe('reserved');
  await expect(dialForTask(care, { ...order, version: 2 }, unavailable)).rejects.toMatchObject({ code: 'changed' });
  const before = (await contactBoard(care, { taskId: task.id })).tasks[0]!;
  expect(before).toMatchObject({ status: 'verify', dialId: order.commandId, attempts: 0 });
  for (const flag of ['cc1.dial', 'cc1.enabled']) {
    await setSetting(flag, false);
    await expect(dialForTask(care, order, adapter)).rejects.toMatchObject({ code: 'forbidden' });
    await setSetting(flag, true);
    expect(await dialForTask(care, order, adapter)).toBe('reserved');
    expect((await contactBoard(care, { taskId: task.id })).tasks[0]).toMatchObject({
      version: before.version, dialId: order.commandId, initialDueOn: before.initialDueOn, dueOn: before.dueOn,
    });
    expect(pbx.originated).toHaveLength(1);
  }
  const { accountId } = await pbxAccount({ domain, allowedIps: [], originate: true });
  await pools.root.query("insert into hdh_staff_extensions(user_id,extension,account_id) values($1,'311',$2)", [
    care.actor.userId,
    accountId,
  ]);
  const callId = await seedCall({
    accountId,
    number: '+998901110301',
    orgId,
    userId: f.aUser.userId,
  });
  await pools.root.query("update hdh_calls set staff_user_id=$2,direction='out' where call_id=$1", [callId, care.actor.userId]);
  const start = { kind: 'start', commandId: randomUUID(), orgId, channel: 'phone', taskId: task.id, callId, goal: 'check' };
  const { answered } = await contactCallChecks(care);
  await expect(contactCommand(care, { ...start, dialId: randomUUID() }, answered)).rejects.toMatchObject({ code: 'changed' });
  const connect = () => contactCommand(care, { ...start, dialId: order.commandId }, answered);
  await pools.root.query('update hdh_calls set identity_checked_on=now() where call_id=$1', [callId]);
  await expect(connect()).rejects.toMatchObject({ code: 'not_found' });
  await pools.root.query(
    'update hdh_calls set started_on=now(), answered_on=now(), ended_on=now(), user_id=$2 where call_id=$1',
    [callId, f.aAdmin.userId],
  );
  await pools.root.query('update hdh_calls set identity_checked_on=now() where call_id=$1', [callId]);
  await expect(connect()).rejects.toMatchObject({ code: 'not_found' });
  await pools.root.query('update hdh_calls set user_id=$2 where call_id=$1', [callId, f.aUser.userId]);
  await expect(connect()).rejects.toMatchObject({ code: 'not_found' });
  await pools.root.query('update hdh_calls set identity_checked_on=now() where call_id=$1', [callId]);
  const external = (await pools.root.query('select external_call_id from hdh_calls where call_id=$1', [callId])).rows[0]
    .external_call_id;
  const recovery = { orgId, taskId: task.id, commandId: randomUUID(), version: 2, dialId: order.commandId };
  setPbxForTests(pbx);
  try {
    const { lookup } = taskCallAdapter(care);
    await expect(recoverDial(care, recovery, lookup, answered)).rejects.toMatchObject({ code: 'not_found' });
    pbx.recordOrderEvent(order.commandId, external);
    pbx.recordOrderEvent(order.commandId, external);
    expect(await pbx.callForOrder(domain, order.commandId, '312')).toBeNull();
    const recovered = await recoverDial(care, recovery, lookup, answered);
    expect(await recoverDial(care, recovery, lookup, answered)).toEqual(recovered);
    pbx.recordOrderEvent(order.commandId, 'second');
    expect(await lookup(order.commandId, orgId)).toBeNull();
    expect(pbx.originated).toHaveLength(1);
  } finally {
    setPbxForTests(null);
  }
  expect((await contactBoard(care, {})).contacts).toHaveLength(1);
  expect((await contactBoard(care, { orgId, personId: f.aUser.userId }, verifiedCallsTx)).contacts).toHaveLength(1);
  expect((await contactBoard(care, { orgId, personId: f.aAdmin.userId }, verifiedCallsTx)).contacts).toHaveLength(0);
});

test('CC1 П19. Явная сверка ручной записи с одним из двух звонков сохраняет единственный контакт', async () => {
  const { care, orgId, f, admin } = await setup();
  const accountId = await channelAccount('pbx');
  const item = await contactCommand(care, { kind: 'start', channel: 'phone', orgId, goal: 'help', commandId: randomUUID() });
  const reference = { kind: 'reconcile', ...item, orgId, reason: 'Сверили по журналу', commandId: randomUUID() };
  const { answered } = await contactCallChecks(care);
  const candidates: string[] = [];
  for (let i = 0; i < 2; i++) {
    const callId = await seedCall({ accountId, number: '+998901110301', orgId, userId: f.aUser.userId });
    candidates.push(callId);
    await pools.root.query("update hdh_calls set staff_user_id=$2,direction='out' where call_id=$1", [callId, care.actor.userId]);
    await pools.root.query(
      "update hdh_calls set started_on='2025-05-10 18:59:00+00', answered_on='2025-05-10 18:59:10+00', ended_on='2025-05-10 19:00:10+00' where call_id=$1",
      [callId],
    );
  }
  await pools.root.query("update hdt_contacts set started_on='2025-05-10 18:59:30+00' where contact_id=$1", [item.id]);
  expect((await reconciliationCandidates(care, item.id)).map((c) => c.id).sort()).toEqual([...candidates].sort());
  expect(await reconciliationCandidates(admin, item.id)).toEqual([]);
  expect((await contactBoard(care, {})).contacts).toMatchObject([{ callId: null }]);
  for (const callId of candidates) {
    const cmd = { ...reference, callId, commandId: randomUUID() };
    if (callId === candidates[0]) {
      await contactCommand(care, cmd, answered);
      await contactCommand(care, cmd, answered);
      expect((await contactBoard(care, {})).contacts[0]?.callId).toBe(callId);
      const day = (date: string) => contactReport(admin, { orgId, from: date, to: date });
      expect((await day('2025-05-10')).calls).toMatchObject([{ id: item.id, verified: true }]);
      expect((await day('2025-05-11')).calls).toHaveLength(0);
    } else await expect(contactCommand(care, { ...cmd, version: 2 }, answered)).rejects.toMatchObject({ code: 'changed' });
  }
  expect(await reconciliationCandidates(care, item.id)).toEqual([]);
  expect((await contactBoard(care, {})).contacts).toMatchObject([{ callId: candidates[0] }]);
  const audit = await pools.root.query(
    "select actor_id from hdc_audit_log where org_id=$1 and diff->>'id'=$2 and diff->>'kind'='reconcile'",
    [orgId, item.id],
  );
  expect(audit.rows).toEqual([{ actor_id: care.actor.userId }]);
});

test('CC1 П07. Отдельное окончание разговора, уведомления и причина пропуска опроса', async () => {
  const { orgId, start, care, admin } = await setup();
  const { id } = await contactCommand(care, start);
  await contactCommand(care, { kind: 'ended', id, orgId, commandId: randomUUID(), version: 1 });
  expect((await contactBoard(care, { wrap: true })).contacts).toHaveLength(1);
  const notices = () =>
    pools.root
      .query("select user_id from hdn_notifications where kind='care_reminder' and payload->>'contactId'=$1", [id])
      .then((r) => r.rows.map((row) => row.user_id));
  const job = { type: 'system', job: 'care.due' } as const;
  await runContactDue(job, new Date(), callEndedTx);
  expect(await notices()).toEqual([]);
  // Суббота, десять рабочих минут до конца смены. Воскресенье пропускается.
  await pools.root.query(
    `update hdt_contacts set started_on='2026-02-07T16:40:00+05:00',
     answers=answers || '{"wrapOn":"2026-02-07T11:50:00.000Z"}'::jsonb where contact_id=$1`,
    [id],
  );
  const checkAt = (time: string) => runContactDue(job, new Date('2026-02-09T' + time + '+05:00'), callEndedTx);
  await checkAt('08:04:59');
  expect(await notices()).toEqual([]);
  await Promise.all([checkAt('08:05:00'), checkAt('08:05:00')]);
  expect(await notices()).toEqual([care.actor.userId]);
  await checkAt('08:49:59');
  expect(await notices()).toEqual([care.actor.userId]);
  await Promise.all([checkAt('08:50:00'), checkAt('08:50:00')]);
  const recipients = await notices();
  expect(recipients).toContain(care.actor.userId);
  expect(recipients).toContain(admin.actor.userId);
  expect(new Set(recipients).size).toBe(recipients.length);
  const finish = {
    kind: 'finish',
    id,
    orgId,
    commandId: randomUUID(),
    version: 2,
    outcome: 'resolved',
    summary: 'Исправлено',
    progress: {
      path: ['yes', 'done'], feedback: 'confirmed',
      surveySkip: 'Опрос уже проходили',
      identityMethod: 'manual', checked: ['hello', 'identity', 'history', 'purpose', 'result', 'confirmation', 'followup', 'agreement'],
    },
  };
  await contactCommand(care, finish);
  expect((await contactBoard(care, { wrap: true })).contacts).toHaveLength(0);
  expect((await contactBoard(care, { id })).contacts[0]?.answers.marks.surveySkip?.author).toBe(care.actor.userId);
});

test.each(['interrupted', 'transfer', 'technical', 'wrong', 'refused', 'missed', 'spam'])(
  'П07. После системного завершения нужно оформить исключение %s с причиной',
  async (outcome) => {
    const { care, admin, start, orgId } = await setup();
    const contact = await contactCommand(care, start);
    await pools.root.query('update hdt_tickets set closed_on=clock_timestamp() where ticket_id=$1', [start.ticketId]);
    await runContactDue({ type: 'system', job: 'care.due' }, new Date(Date.now() + 60000), callEndedTx);
    const pending = (await contactBoard(care, { wrap: true })).contacts;
    expect(pending.map((c) => c.contactId)).toContain(contact.id);
    const finish = { ...contact, orgId, kind: 'finish', outcome, commandId: randomUUID(), summary: 'Учебное исключение' };
    const reason = 'Пояснение оператора';
    const followUp = ['interrupted', 'transfer', 'technical'].includes(outcome)
      ? { promise: 'Проверить и перезвонить', due: new Date(Date.now() + 86400000).toISOString() }
      : {};
    await expect(contactCommand(care, { ...finish, ...followUp })).rejects.toMatchObject({ code: 'invalid_input' });
    if (outcome === 'transfer' || outcome === 'interrupted')
      await expect(contactCommand(care, { ...finish, reason })).rejects.toMatchObject({ code: 'invalid_input' });
    const command = { ...finish, ...followUp, reason };
    const saved = await contactCommand(care, command);
    expect(await contactCommand(care, command)).toEqual(saved);
    const view = await contactBoard(admin, { id: contact.id });
    expect(view.contacts[0]).toMatchObject({ outcome, ownerId: care.actor.userId, status: 'closed', answers: { reason } });
    expect(view.tasks).toHaveLength(followUp.promise ? 1 : 0);
    expect((await contactBoard(care, { wrap: true })).contacts).toHaveLength(0);
  },
);

test('CC1 П12, П16. Начало разговора вне окна блокируется, загрузка фиксирует повтор строки', async () => {
  const { orgId, care, admin } = await setup();
  const tomorrow = (new Date().getUTCDay() + 1) % 7;
  const preview = await previewCampaign(admin, {
    mode: 'manual',
    ids: [orgId, orgId],
    team: [care.actor.userId],
    goal: 'check',
    name: 'Проверка',
    limit: 10,
    window: { zone: 'UTC', from: '09:00', until: '16:00', days: [tomorrow] },
    due: new Date(Date.now() + 3 * 86400000).toISOString(),
  });
  expect(preview.rows.map((r) => r.reason)).toEqual(['ready', 'duplicate']);
  await changeCampaign(admin, { kind: 'launch', id: preview.id, version: 1 });
  const task = (await contactBoard(care, { orgId })).tasks[0]!;
  await expect(
    contactCommand(care, { kind: 'start', orgId, taskId: task.taskId, channel: 'phone', goal: 'check', commandId: randomUUID() }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
});

test('П02, П06. Другая линия не видит содержимое контакта и не обходит его через макрос', async () => {
  const { f, admin, orgId, start } = await setup();
  const line = staffCtx(f.l1);
  const number = f.tickets.aOrg.number;
  const item = await contactCommand(admin, start);
  expect((await contactBoard(line, { orgId })).contacts).toHaveLength(0);
  const close = () => setStatus(line, { number, to: 'resolved', resolution: 'solved' }, { byMacro: true });
  await expect(close()).rejects.toMatchObject({ code: 'contact_incomplete' });
  await contactCommand(admin, {
    ...item,
    orgId,
    kind: 'finish',
    outcome: 'refused',
    summary: 'Учебный отказ',
    reason: 'Отказ',
    commandId: randomUUID(),
  });
  expect((await pools.root.query('select * from hdt_contact_gates where ticket_id=$1', [start.ticketId])).rowCount).toBe(0);
});

test('CC1 П02, П06. Принятие чата и повтор команды, закрытие через макрос', async () => {
  const { f, admin, orgId } = await setup();
  const { number, ticketId } = f.tickets.aOrg;
  await pools.root.query("update hdt_tickets set source='chat' where ticket_id=$1", [ticketId]);
  await takeTicket(admin, number);
  await takeTicket(admin, number);
  const board = await contactBoard(admin, { orgId });
  expect(board.contacts).toHaveLength(1);
  expect(board.contacts[0]).toMatchObject({ ticketId, status: 'open', ownerId: admin.actor.userId });
  await expect(setStatus(admin, { number, to: 'resolved', resolution: 'solved' }, { byMacro: true })).rejects.toMatchObject({
    code: 'contact_incomplete',
  });
});

async function setup() {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  const orgId = f.orgA.orgId;
  await setPilotOrg(admin, { orgId, pilot: true });
  await setSetting('cc1.enabled', true);
  await setSetting('cc1.operators', true);
  const start = {
    kind: 'start',
    commandId: randomUUID(),
    orgId,
    ticketId: f.tickets.aOrg.ticketId,
    channel: 'chat',
    goal: 'help',
  };
  return { f, admin, care, orgId, start };
}

test('CC1 П02, П03, П08. Повтор, версия, передача и одно обещание', async () => {
  const { care, admin, f, orgId, start } = await setup();
  const pair = await Promise.all([contactCommand(care, start), contactCommand(care, start)]);
  expect(pair[0]).toEqual(pair[1]);
  const id = pair[0]!.id;
  const ref = { orgId, id, version: 1, commandId: randomUUID() };
  await expect(contactCommand(care, { ...start, goal: 'renew' })).rejects.toMatchObject({ code: 'changed' });
  await expect(contactCommand(care, { ...ref, kind: 'finish', summary: 'Готово', outcome: 'resolved' })).rejects.toMatchObject({
    code: 'invalid_input',
  });
  await contactCommand(care, { ...ref, kind: 'transfer', ownerId: f.adminStaff.userId });
  await expect(
    contactCommand(admin, { ...ref, kind: 'transfer', commandId: randomUUID(), ownerId: f.care.userId }),
  ).rejects.toMatchObject({ code: 'changed' });
  const done = {
    ...ref,
    version: 2,
    commandId: randomUUID(),
    kind: 'finish',
    outcome: 'callback',
    summary: 'Вернуться завтра',
    promise: 'Обсудить срок',
    due: new Date(Date.now() + 86400000).toISOString(),
    reason: 'Клиент попросил перезвонить',
  };
  await expect(contactCommand(care, done)).rejects.toMatchObject({ code: 'forbidden' });
  const saved = await contactCommand(admin, done);
  expect(await contactCommand(admin, done)).toEqual(saved);
  const view = await contactBoard(admin, { orgId });
  expect(view.tasks).toHaveLength(1);
  expect(view.contacts[0]).toMatchObject({ status: 'closed', version: 3 });
  expect(view.tasks[0]).toMatchObject({ ownerId: f.adminStaff.userId, contactId: id });
  const second = await contactCommand(care, { ...start, commandId: randomUUID() });
  expect(second.id).not.toBe(id);
  const panel = await contactBoard(care, { id: second.id });
  expect(panel.upcoming).toEqual([
    expect.objectContaining({ taskId: view.tasks[0]!.taskId, contactId: id, ownerId: f.adminStaff.userId }),
  ]);
  expect(view.upcoming).toEqual([]);
});

test('CC1 П28. Доступ ограничен пилотом и обращением той же организации', async () => {
  const { care, f, orgId, start, admin } = await setup();
  await expect(contactCommand(staffCtx(f.l1), start)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(contactCommand(care, { ...start, orgId: f.orgB.orgId })).rejects.toMatchObject({ code: 'not_found' });
  const other = (await pools.root.query('select ticket_id from hdt_tickets where org_id=$1 limit 1', [f.orgB.orgId])).rows[0];
  await expect(contactCommand(care, { ...start, ticketId: other.ticket_id })).rejects.toMatchObject({ code: 'not_found' });
  await contactCommand(care, start);
  await setPilotOrg(admin, { orgId, pilot: false });
  await expect(contactCommand(care, start)).rejects.toMatchObject({ code: 'not_found' });
  await expect(contactBoard(care, { orgId })).rejects.toMatchObject({ code: 'not_found' });
});

test('CC1 П13, П14, П16. Проверка до запуска и один исполнитель', async () => {
  const { admin, care, orgId } = await setup();
  const options = {
    name: 'Учебная кампания',
    goal: 'check',
    ids: [orgId, orgId, 'x'],
    team: [],
    limit: 4,
    mode: 'manual',
    due: new Date(Date.now() + 86400000).toISOString(),
  };
  const preview = await previewCampaign(admin, options);
  expect(preview.rows.map((r) => r.reason)).toEqual(['ready', 'duplicate', 'unknown']);
  expect((await contactBoard(admin, {})).tasks).toHaveLength(0);
  const ref = { id: preview.id, kind: 'launch', version: 1 };
  await changeCampaign(admin, ref);
  await expect(changeCampaign(admin, ref)).rejects.toMatchObject({ code: 'changed' });
  const board = await contactBoard(admin, { campaignId: ref.id });
  expect(board.tasks).toHaveLength(1);
  const task = board.tasks[0]!;
  const results = await Promise.allSettled(
    [care, admin].map((ctx) =>
      contactCommand(ctx, {
        kind: 'claim',
        commandId: randomUUID(),
        orgId,
        id: task.taskId,
        version: 1,
      }),
    ),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  await changeCampaign(admin, { ...ref, kind: 'pause', version: 2 });
  const owner = (await contactBoard(admin, {})).tasks[0]!.ownerId;
  await expect(
    contactCommand(owner === admin.actor.userId ? admin : care, {
      kind: 'start',
      orgId,
      commandId: randomUUID(),
      channel: 'phone',
      taskId: task.taskId,
      goal: 'check',
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  await changeCampaign(admin, { ...ref, kind: 'cancel', version: 3 });
  expect((await contactBoard(admin, {})).tasks).toHaveLength(0);
});

test.each(goals)('CC1 П04, П05. Проверка, отзыв и явная смена сценария %s', async (goal) => {
  const { admin, care, orgId, start } = await setup();
  const draft = { kind: 'draft', goal, steps: flowFor(goal) };
  const scriptId = await editScript(care, draft);
  const publish = { kind: 'publish', goal, scriptId };
  await expect(editScript(care, publish)).rejects.toMatchObject({ code: 'forbidden' });
  await editScript(care, {
    ...publish,
    kind: 'submit',
    paths: [
      ['yes', 'done'],
      ['yes', 'problem', 'later'],
      ['yes', 'problem', 'assign'],
      ['yes', 'problem', 'stop'],
      ['yes', 'assign'],
      ['later'],
      ['stop'],
    ],
  });
  await editScript(admin, publish);
  const contact = await contactCommand(care, { ...start, goal });
  const selected = (await contactBoard(care, { id: contact.id })).contacts[0]!;
  expect(selected).toMatchObject({ goal, script: { scriptId } });
  await editScript(admin, { ...publish, kind: 'revoke' });
  const ref = { ...contact, orgId, commandId: randomUUID() };
  await expect(contactCommand(care, { ...ref, kind: 'save', path: ['yes'], checked: [] })).rejects.toMatchObject({
    code: 'changed',
  });
  await contactCommand(care, { ...ref, kind: 'changeScript', goal, reason: 'Новая редакция' });
  await contactCommand(care, { ...ref, version: 2, commandId: randomUUID(), kind: 'save', path: ['yes'], checked: ['hello'] });
  expect((await contactBoard(admin, { id: contact.id })).contacts[0]!.answers.marks.hello!.author).toEqual(care.actor.userId);
  await contactCommand(care, { ...ref, version: 3, commandId: randomUUID(), kind: 'save', path: [], checked: ['hello'] });
  const { answers } = (await contactBoard(admin, { id: contact.id })).contacts[0]!;
  expect(answers.path).toEqual([]);
  expect(answers.previous?.at(-1)).toMatchObject({ path: ['yes'], staleFrom: 0 });
});

test('CC1 П20-П23. Нет записи, нет балла. Самопроверка запрещена', async () => {
  const { admin, care, orgId } = await setup();
  const ref = await contactCommand(care, { kind: 'start', commandId: randomUUID(), orgId, channel: 'phone', goal: 'check' });
  await contactCommand(care, {
    ...ref,
    orgId,
    commandId: randomUUID(),
    kind: 'finish',
    summary: 'Нет ответа',
    reason: 'Недозвон',
    outcome: 'missed',
  });
  const data = {
    orgId,
    id: ref.id,
    agentId: care.actor.userId,
    version: 0,
    values: [],
    critical: false,
    evidence: 'Нет записи',
    advice: 'Проверить позже',
  };
  await expect(reviewContact(care, data)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(reviewContact(admin, { ...data, values: [2, 2, 1, 2, 1] })).rejects.toMatchObject({ code: 'invalid_input' });
  await reviewContact(admin, data);
  expect((await contactBoard(care, { id: ref.id })).reviews[0]).toMatchObject({ score: null, status: 'insufficient' });
});

test('CC1 П21-П23. 35 реплик, запрет на внутреннюю заметку и повторное решение другим проверяющим', async () => {
  const { admin, care, orgId, start, f } = await setup();
  const contact = await contactCommand(care, start);
  const args = [orgId, start.ticketId, care.actor.userId];
  const { rows } = await pools.root.query(
    `insert into hdt_ticket_messages (org_id,ticket_id,author_id,author_type,body,is_internal,source)
    select $1,$2,$3,'staff','Проверка '||n,n=36,'staff' from generate_series(1,36) n returning message_id`,
    args,
  );
  const other = await asActor(pools.root, system, (db) =>
    db.query(
      `insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal,is_auto,source,ai_payload)
       values ($1,$2,null,'system','Автоответ',false,true,'staff',null),
              ($1,$2,null,'ai','Ответ бота',false,false,'staff','{"kind":"handoff"}'),
              ($1,$2,$3,'client','Ответ клиента',false,false,'portal',null) returning message_id`,
      [orgId, start.ticketId, f.aUser.userId],
    ),
  );
  const { messages } = await contactMessages(admin, contact.id);
  expect(messages.filter((m) => m.author === care.actor.userId && !m.auto)).toHaveLength(35);
  expect(messages.map((m) => m.id)).toEqual(expect.arrayContaining(other.rows.map((m) => m.message_id)));
  const saved = await contactCommand(care, {
    ...contact,
    orgId,
    commandId: randomUUID(),
    kind: 'save',
    path: ['yes', 'done'], feedback: 'confirmed',
    identityMethod: 'manual', checked: ['hello', 'identity', 'history', 'purpose', 'result', 'confirmation', 'followup', 'agreement', 'survey'],
  });
  await contactCommand(care, {
    ...saved,
    orgId,
    commandId: randomUUID(),
    kind: 'finish',
    outcome: 'resolved',
    summary: 'Вопрос решён',
  });
  const review = {
    id: saved.id,
    orgId,
    version: 0,
    agentId: care.actor.userId,
    evidence: 'Проверка',
    advice: 'Уточнить',
    critical: false,
    messageId: rows[34].message_id,
    values: [2, 2, 1, 2, 1],
  };
  for (const message of [rows[35], ...other.rows]) {
    await expect(reviewContact(admin, { ...review, messageId: message.message_id })).rejects.toMatchObject({
      code: 'invalid_input',
    });
  }
  const summary = () =>
    contactReport(admin, {
      orgId,
      ownerId: care.actor.userId,
      from: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
      to: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    });
  await reviewContact(admin, review);
  expect((await summary()).totals).toMatchObject({ quality: 80, graded: 1, disputed: 0 });
  await reviewContact(care, {
    orgId,
    id: saved.id,
    version: 1,
    agentId: care.actor.userId,
    dispute: true,
    evidence: 'Возражение',
  });
  expect((await summary()).totals).toMatchObject({ quality: null, graded: 0, disputed: 1 });
  await expect(reviewContact(admin, { ...review, version: 2 })).rejects.toMatchObject({ code: 'forbidden' });
  await reviewContact(staffCtx(await staffWithRole('care')), { ...review, version: 2, critical: true });
  const final = await summary();
  expect(final.totals).toMatchObject({ quality: 0, graded: 1, disputed: 0 });
  expect(final.operations).toMatchObject({ pairs: 1, reviewCoverage: 100, critical: 1 });
  expect((await contactBoard(care, { id: saved.id })).reviews.map((r) => [r.status, r.score])).toEqual([
    ['final', 0],
    ['disputed', 80],
    ['published', 80],
  ]);
});

test('CC1 П20. Тестовый звонок привязан к сотруднику. Оценка зависит от разрешения и интервала', async () => {
  const { admin, care, orgId, f } = await setup();
  await setSetting('telephony.recording', true);
  const pbx = new MemoryPbx();
  setPbxForTests(pbx);
  const uuid = randomUUID();
  pbx.known.add(uuid);
  const callId = await (async () => {
    try {
      const ended = await endedCallWithRecording(await pbxAccount(), uuid, 'https://smartup.onpbx.ru/records/cc1.mp3');
      return ended.call_id;
    } finally {
      setPbxForTests(null);
    }
  })();
  await pools.root.query('update hdh_calls set staff_user_id=$2,org_id=$3,user_id=$4 where call_id=$1', [
    callId,
    care.actor.userId,
    orgId,
    f.aUser.userId,
  ]);
  const data = { commandId: randomUUID(), orgId, kind: 'start', goal: 'help', channel: 'phone', callId };
  expect((await pools.root.query('select call_id from hdh_call_recordings where call_id=$1', [callId])).rowCount).toBe(1);
  await expect(contactCommand(admin, data, (await contactCallChecks(admin)).answered)).rejects.toMatchObject({
    code: 'not_found',
  });
  const contact = await contactCommand(care, data, (await contactCallChecks(care)).answered);
  await contactCommand(care, {
    ...contact,
    orgId,
    commandId: randomUUID(),
    kind: 'finish',
    outcome: 'refused',
    summary: 'Не требуется',
    reason: 'Отказ',
  });
  const review = {
    id: contact.id,
    orgId,
    version: 0,
    agentId: care.actor.userId,
    evidence: 'Пример',
    advice: 'Проверить',
    critical: false,
    from: 0,
    to: 50,
    values: [2, 2, 1, 2, 1],
  };
  await setSetting('telephony.recording', false);
  await expect(reviewContact(admin, review, (await contactCallChecks(admin)).recording)).rejects.toMatchObject({
    code: 'invalid_input',
  });
  await setSetting('telephony.recording', true);
  await expect(reviewContact(admin, { ...review, to: 70 }, (await contactCallChecks(admin)).recording)).rejects.toMatchObject({
    code: 'invalid_input',
  });
  await reviewContact(admin, review, (await contactCallChecks(admin)).recording);
  expect((await contactBoard(care, { id: contact.id })).reviews[0]?.score).toBe(80);
  const period = {
    from: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
    to: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  };
  expect((await contactReport(admin, period)).totals.quality).toBe(80);
  await expect(contactReport(care, period)).rejects.toMatchObject({ code: 'forbidden' });
});

test('CC1 П28. Исполнитель видит свои диалоги и оценки, кампания и чужая переписка недоступны', async () => {
  const { f, admin, start, orgId } = await setup();
  const line = staffCtx(f.l1);
  await pools.root.query('update hdt_tickets set assignee_id=$1 where ticket_id=$2', [f.l1.userId, start.ticketId]);
  const item = await contactCommand(line, start);
  expect((await contactBoard(line, { id: item.id })).contacts[0]?.ownerId).toBe(f.l1.userId);
  await expect(previewCampaign(line, {})).rejects.toMatchObject({ code: 'forbidden' });
  const other = await contactCommand(admin, { ...start, ticketId: f.tickets.aPrivate.ticketId, commandId: randomUUID() });
  await expect(contactBoard(line, { id: other.id })).rejects.toMatchObject({ code: 'not_found' });
  await expect(contactMessages(line, other.id)).rejects.toMatchObject({ code: 'not_found' });
  await contactCommand(line, {
    ...item,
    commandId: randomUUID(),
    kind: 'finish',
    orgId,
    outcome: 'callback',
    summary: 'Вернуться',
    reason: 'Занят',
    promise: 'Помочь',
    due: new Date(Date.now() + 86400000).toISOString(),
  });
  await reviewContact(admin, {
    orgId,
    id: item.id,
    agentId: f.l1.userId,
    version: 0,
    values: [],
    critical: false,
    evidence: 'Мало данных',
    advice: 'Позвонить',
  });
  const board = await contactBoard(line, { id: item.id });
  expect(board.reviews).toHaveLength(1);
  expect(board.tasks).toHaveLength(1);
  expect(board.tasks[0]?.contactId).toBe(item.id);
});

test('CC1 П16, П27. Обязательство остаётся у кампании, закрытие без результата не засчитывается', async () => {
  const { admin, care, orgId } = await setup();
  const due = new Date(Date.now() + 86400000).toISOString();
  const preview = await previewCampaign(admin, {
    name: 'Контроль',
    goal: 'help',
    ids: [orgId],
    team: [care.actor.userId],
    limit: 1,
    mode: 'manual',
    due,
  });
  const ref = { id: preview.id, kind: 'launch', version: 1 };
  await changeCampaign(admin, ref);
  const filter = { campaignId: ref.id };
  const task = (await contactBoard(care, filter)).tasks[0]!;
  await expect(
    contactCommand(care, { kind: 'complete', commandId: randomUUID(), orgId, id: task.taskId, version: 1, reason: 'Без звонка' }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  const start = await contactCommand(care, {
    kind: 'start',
    orgId,
    channel: 'phone',
    taskId: task.taskId,
    commandId: randomUUID(),
    goal: 'help',
  });
  const period = {
    from: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
    to: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  };
  expect((await contactReport(admin, period)).calls).toHaveLength(0);
  await contactCommand(care, {
    kind: 'finish',
    ...start,
    orgId,
    commandId: randomUUID(),
    outcome: 'callback',
    summary: 'Договорились',
    reason: 'Позже',
    due,
    promise: 'Проверить',
  });
  await expect(changeCampaign(admin, { ...ref, kind: 'complete', version: 2 })).rejects.toMatchObject({ code: 'invalid_input' });
  await changeCampaign(admin, { ...ref, kind: 'cancel', version: 2 });
  expect((await contactBoard(care, filter)).tasks[0]).toMatchObject({ status: 'scheduled', contactId: start.id });
  expect((await contactBoard(care, { ...filter, result: 'callback' })).tasks[0]?.taskId).toBe(task.taskId);
});

test('CC1 П13, П30. Отказ другой линии и остановка сервиса не раскрывают чужой текст', async () => {
  const { admin, f, orgId, start } = await setup();
  const line = staffCtx(f.l1);
  await pools.root.query('update hdt_tickets set assignee_id=$1 where ticket_id=$2', [f.l1.userId, start.ticketId]);
  const chat = await contactCommand(line, start);
  await contactCommand(line, {
    ...chat,
    orgId,
    commandId: randomUUID(),
    kind: 'finish',
    outcome: 'callback',
    reason: 'Позже',
    promise: 'Уточнить',
    summary: 'Проверить',
    due: new Date(Date.now() + 86400000).toISOString(),
  });
  const phone = await contactCommand(admin, { orgId, commandId: randomUUID(), kind: 'start', goal: 'help', channel: 'phone' });
  await contactCommand(admin, {
    ...phone,
    orgId,
    commandId: randomUUID(),
    kind: 'finish',
    outcome: 'refused',
    reason: 'Отказ',
    summary: 'Чужая заметка',
  });
  const board = await contactBoard(line, { orgId });
  expect(JSON.stringify(board)).not.toContain('Чужая заметка');
  const taskId = board.tasks[0]!.taskId;
  await pools.root.query("update hdt_contact_tasks set due_on=now()-interval '1 minute' where task_id=$1", [taskId]);
  await expect(
    contactCommand(line, { kind: 'start', orgId, taskId, goal: 'help', channel: 'phone', commandId: randomUUID() }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await setSetting('cc1.enabled', false);
  await expect(contactBoard(admin, {})).rejects.toMatchObject({ code: 'forbidden' });
  await expect(editScript(admin, { kind: 'draft', goal: 'help', steps: flowFor('help') })).rejects.toMatchObject({
    code: 'forbidden',
  });
});

test('CC1 П14. Свободную задачу нельзя взять в обход состава и лимита команды', async () => {
  const { admin, care, orgId, f } = await setup();
  await setPilotOrg(admin, { orgId: f.orgB.orgId, pilot: true });
  const due = new Date(Date.now() + 86400000).toISOString();
  const preview = await previewCampaign(admin, {
    name: 'Лимит',
    goal: 'help',
    ids: [orgId, f.orgB.orgId],
    team: [care.actor.userId],
    limit: 1,
    mode: 'manual',
    due,
  });
  await changeCampaign(admin, { id: preview.id, kind: 'launch', version: 1 });
  const task = (await contactBoard(care, {})).tasks.find((t) => !t.ownerId)!;
  const claim = { kind: 'claim', orgId: task.orgId, id: task.taskId, version: 1, commandId: randomUUID() };
  await expect(contactCommand(admin, claim)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(contactCommand(care, claim)).rejects.toMatchObject({ code: 'changed' });
});

test('CC1 П18, П19. Разные идентификаторы звонка не открывают два контакта по одной задаче', async () => {
  const { admin, care, orgId, f } = await setup();
  const accountId = await channelAccount('pbx');
  const task = await contactCommand(admin, {
    kind: 'create',
    orgId,
    goal: 'check',
    ownerId: care.actor.userId,
    note: 'Учебная задача',
    commandId: randomUUID(),
    due: new Date(Date.now() + 3600000).toISOString(),
  });
  const resolve = (await contactCallChecks(care)).answered;
  async function call() {
    const callId = await seedCall({ accountId, number: '+998901110301', orgId, userId: f.aUser.userId });
    await pools.root.query("update hdh_calls set staff_user_id=$2,direction='out' where call_id=$1", [callId, care.actor.userId]);
    return { kind: 'start', orgId, channel: 'phone', taskId: task.id, goal: 'check', callId, commandId: randomUUID() };
  }
  const cmd = await call();
  const other = await call();
  const item = await contactCommand(care, cmd, resolve);
  await expect(contactCommand(care, other, resolve)).rejects.toMatchObject({ code: 'already_taken' });
  const progress = {
    path: ['yes', 'done'], feedback: 'confirmed',
    identityMethod: 'manual', checked: ['hello', 'identity', 'history', 'purpose', 'result', 'confirmation', 'followup', 'agreement', 'survey'],
  };
  await contactCommand(care, {
    ...item,
    orgId,
    kind: 'finish',
    outcome: 'resolved',
    summary: 'Выполнено',
    progress,
    commandId: randomUUID(),
  });
  expect((await contactBoard(admin, { status: 'done' })).tasks).toHaveLength(1);
  const period = {
    from: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
    to: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  };
  expect((await contactReport(admin, period)).totals).toMatchObject({ verified: 100, plan: 100, manual: null });
  await setSetting('cc1.operators', false);
  await expect(contactBoard(staffCtx(f.l1), {})).rejects.toMatchObject({ code: 'forbidden' });
  expect((await contactBoard(care, {})).contacts).toHaveLength(1);
});

test('CC1.36. Запрет записи закрывает материал на уровне звонка и не отменяется повторной отметкой',async()=>{
  const {care,orgId,f}=await setup();
  const accountId=await channelAccount('pbx');
  const callId=await seedCall({accountId,number:'+998901110301',orgId,userId:f.aUser.userId});
  await pools.root.query("update hdh_calls set staff_user_id=$2,direction='out' where call_id=$1",[callId,care.actor.userId]);
  const contact=await contactCommand(care,{kind:'start',orgId,channel:'phone',goal:'help',callId,commandId:randomUUID()},(await contactCallChecks(care)).answered);
  const update={...contact,orgId,kind:'save',path:[],checked:[],recording:'denied',commandId:randomUUID()};
  const ref=await contactCommand(care,update);
  expect((await pools.root.query('select cc1_media_blocked from hdh_calls where call_id=$1',[callId])).rows[0].cc1_media_blocked).toBe(true);
  await expect(contactCommand(care,{...update,...ref,recording:'told',commandId:randomUUID()})).rejects.toMatchObject({code:'invalid_input'});
});
