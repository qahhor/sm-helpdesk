import { setMemberPhone } from '@/modules/hdu/api/phones';
import { runContactDue } from '@/modules/hdt/api/contact-due';
import { randomUUID } from 'node:crypto';
import { test, expect } from 'vitest';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { campaignDirectory, changeCampaign, listCampaigns, previewCampaign, runDailyCampaigns } from '@/modules/hdt/api/contact-campaigns';
import { changeConsent } from '@/modules/hdt/api/contact-consent';
import { contactReport, exportContacts } from '@/modules/hdt/api/contact-report';
import { loadDraft } from '@/modules/hdt/api/agent-messages';
import { incomingContactsTx } from '@/modules/hdh/api/contact-calls';
import { editScript, flowFor } from '@/modules/hdr/api/contact-scripts';
import { dialForTask } from '@/modules/hdt/api/contact-dial';
import { staffCtx } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { setSetting } from './helpers/recordings';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();

test('П06, П08. Заготовка доступна после проверки личности и не публикуется автоматически', async () => {
  const { care, f, orgId } = await setup();
  const ticket = f.tickets.aOrg;
  const ref = await contactCommand(care, {
    kind: 'start',
    channel: 'chat',
    goal: 'help',
    orgId,
    ticketId: ticket.ticketId,
    commandId: randomUUID(),
  });
  const insert = { kind: 'insert', orgId, ...ref, commandId: randomUUID(), locale: 'ru' };
  await expect(contactCommand(care, insert)).rejects.toMatchObject({ code: 'forbidden' });
  const draft = { summary: 'Учебное резюме', promise: 'Напомнить', reason: 'Обрыв' };
  const saved = await contactCommand(care, {
    ...ref,
    orgId,
    kind: 'save',
    commandId: randomUUID(),
    path: [],
    checked: ['identity'],
    identityMethod: 'manual',
    draft,
  });
  expect((await contactBoard(care, { id: ref.id })).contacts[0]?.answers.draft).toEqual(draft);
  const progress = {
    path: [],
    checked: ['identity'],
    identityMethod: 'account',
    draft: { ...draft, summary: 'Уточнение перед вставкой' },
  };
  await expect(
    contactCommand(care, { ...insert, version: saved.version, progress: { ...progress, checked: [] } }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  const approved = { ...insert, version: saved.version, progress };
  const inserted = await contactCommand(care, approved);
  expect((await contactBoard(care, { id: ref.id })).contacts[0]?.answers.draft).toEqual(progress.draft);
  const msg = await loadDraft(care, ticket.number);
  expect(msg?.internal).toBe(false);
  expect(msg?.body.length).toBeGreaterThan(0);
  await contactCommand(care, approved);
  expect((await loadDraft(care, ticket.number))?.body).toEqual(msg?.body);
  const last = { ...draft, summary: 'Новый итог до автосохранения' };
  await contactCommand(care, {
    ...inserted,
    orgId,
    commandId: randomUUID(),
    kind: 'transfer',
    ownerId: f.adminStaff.userId,
    note: 'Проверить ответ коллеги',
    progress: { ...progress, draft: last },
  });
  const next = (await contactBoard(staffCtx(f.adminStaff), { id: ref.id })).contacts[0]!;
  expect(next.answers.draft).toEqual(last);
  expect(next.answers.handoff).toMatchObject({
    author: f.care.userId,
    recipient: f.adminStaff.userId,
    note: 'Проверить ответ коллеги',
  });
  expect(next.answers.identityMethod).toBe('account');
  expect(next.answers.marks.identity?.author).toBe(f.care.userId);
});

test('П27. Выгрузка для руководителя не включает текст поручения', async () => {
  const { care, admin, orgId, plan } = await setup();
  const command = await contactCommand(admin, {
    kind: 'create',
    orgId,
    goal: 'check',
    note: plan.name,
    due: plan.due,
    commandId: randomUUID(),
  });
  const filter = {
    orgId,
    from: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
    to: new Date(Date.now() + 55 * 86400000).toISOString().slice(0, 10),
  };
  await expect(exportContacts(care, filter)).rejects.toMatchObject({ code: 'forbidden' });
  const result = await exportContacts(admin, filter);
  expect(result).toContain(command.id);
  expect(result).not.toContain(plan.name);
});
async function setup() {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff),
    care = staffCtx(f.care);
  const orgId = f.orgA.orgId;
  await setSetting('cc1.enabled', true);
  await setPilotOrg(admin, { orgId, pilot: true });
  const due = new Date(Date.now() + 50 * 86400000).toISOString();
  const plan = { name: 'Учебный обзвон', goal: 'check', mode: 'manual', due, limit: 3, team: [care.actor.userId], ids: [] };
  return { admin, care, f, orgId, plan };
}
test('CC1. Реестр кампаний проверяет доступ, фильтрует до пагинации и отличает отмену от выполнения', async () => {
  const {admin, care, orgId, plan} = await setup();
  const draft = await previewCampaign(admin, {...plan, name:'Учебный обзвон 100%', ids:[orgId, orgId]});
  await expect(campaignDirectory(care, {})).rejects.toMatchObject({code:'forbidden'});
  const filter = {find:'  ОБЗВОН 100% ',source:'manual',member:care.actor.userId,purpose:'check'};
  const result = await campaignDirectory(admin,filter);
  expect(result.rows).toMatchObject([{id:draft.id, included:1, volume:2, status:'draft'}]);
  expect(result.counts.get('draft')).toBe(1);
  for(const other of [{state:'paused'},{source:'renewal'},{purpose:'help'},{member:admin.actor.userId},{offset:50},{find:'100_'}]){
    expect((await campaignDirectory(admin,{...filter,...other})).rows).toHaveLength(0);
  }
  await changeCampaign(admin,{id:draft.id,kind:'launch',version:1});
  expect((await campaignDirectory(admin,{...filter,state:'active'})).rows[0]?.progress)
    .toMatchObject({open:1,late:0,total:1,cancelled:0});
  await changeCampaign(admin,{id:draft.id,kind:'pause',version:2});
  await expect(changeCampaign(admin,{id:draft.id,kind:'complete',version:3})).rejects.toMatchObject({code:'invalid_input'});
  await changeCampaign(admin,{id:draft.id,kind:'cancel',version:3});
  expect((await campaignDirectory(admin,filter)).rows[0]?.progress).toMatchObject({open:0,cancelled:1});
  await setPilotOrg(admin,{orgId,pilot:false});
  const hidden = await campaignDirectory(admin,filter);
  expect(hidden.rows).toHaveLength(0);
  expect(hidden.counts.size).toBe(0);
  const period = {from:'2026-12-01',to:'2026-12-31',campaignId:draft.id};
  await expect(contactReport(admin,period)).rejects.toMatchObject({code:'not_found'});
  await expect(exportContacts(admin,period)).rejects.toMatchObject({code:'not_found'});
});

test('П13. Строки CSV и повторная проверка участника перед запуском', async () => {
  const { admin, care, f, orgId, plan } = await setup();
  const csv = [
    'organization,contact,goal,due',
    orgId + ',' + randomUUID() + ',check,' + plan.due,
    orgId + ',' + f.aUser.userId + ',check,2000-01-01T00:00:00Z',
    orgId + ',' + f.aUser.userId + ',check,' + plan.due,
    orgId + ',' + f.aUser.userId + ',check,' + plan.due,
    'неполная строка',
  ].join('\r\n');
  const preview = await previewCampaign(admin, { ...plan, csv });
  expect(preview.rows.map((r) => [r.line, r.reason])).toEqual([
    [2, 'person'],
    [3, 'deadline'],
    [4, 'ready'],
    [5, 'duplicate'],
    [6, 'csv'],
  ]);
  expect((await contactBoard(admin, {})).tasks).toHaveLength(0);
  await pools.root.query("update hdu_memberships set state='passive' where user_id=$1 and org_id=$2", [f.aUser.userId, orgId]);
  const launch = { kind: 'launch', id: preview.id, version: 1 };
  await expect(changeCampaign(admin, launch)).rejects.toMatchObject({ code: 'changed' });
  await pools.root.query("update hdu_memberships set state='active' where user_id=$1 and org_id=$2", [f.aUser.userId, orgId]);
  await changeCampaign(admin, launch);
  const { tasks } = await contactBoard(admin, {});
  expect(tasks).toMatchObject([{ orgId, personId: f.aUser.userId }]);
  const task = tasks[0]!;
  const start = { kind: 'start', orgId, taskId: task.taskId, channel: 'phone', goal: 'check', commandId: randomUUID() };
  const attempt = {
    kind: 'attempt', orgId, id: task.taskId, version: task.version, commandId: randomUUID(), outcome: 'missed', reason: 'Нет ответа',
  };
  const change = (state: string) => pools.root.query('update hdu_memberships set state=$3 where user_id=$1 and org_id=$2', [
    f.aUser.userId, orgId, state,
  ]);
  await setSetting('cc1.dial', true);
  await change('passive');
  let sent = 0;
  await expect(contactCommand(care, start)).rejects.toMatchObject({ code: 'changed' });
  await expect(contactCommand(care, attempt)).rejects.toMatchObject({ code: 'changed' });
  await expect(
    dialForTask(care, { orgId, taskId: task.taskId, version: task.version, commandId: randomUUID() }, {
      prepare: async () => async () => ({ ok: ++sent === 1 }),
    }),
  ).rejects.toMatchObject({ code: 'changed' });
  expect(sent).toBe(0);
  expect((await contactBoard(admin, {})).tasks[0]).toMatchObject({ version: task.version, dialId: null, attempts: 0 });
  await change('active');
  await expect(contactCommand(care, start)).resolves.toMatchObject({ version: 1 });
});
test('П13. После нового согласия повтор прежней команды не снимает следующий запрет', async () => {
  const { admin, care, orgId, plan } = await setup();
  const ref = { orgId, goal: plan.goal, reason: 'Учебное подтверждение' };
  await changeConsent(care, { ...ref, kind: 'block', commandId: randomUUID() });
  const [block] = (await contactBoard(admin, { orgId })).blocks;
  const release = { ...ref, refusalId: block!.id, kind: 'release', commandId: randomUUID() };
  await expect(changeConsent(care, release)).rejects.toMatchObject({ code: 'forbidden' });
  await changeConsent(admin, release);
  await changeConsent(care, { ...ref, kind: 'block', commandId: randomUUID() });
  await changeConsent(admin, release);
  const cmd = { orgId, kind: 'create', goal: plan.goal, note: plan.name, due: plan.due, commandId: randomUUID() };
  await expect(contactCommand(care, cmd)).rejects.toMatchObject({ code: 'forbidden' });
});
test('П12, П30. Дополнительный список организаций и ежедневный отбор без дублирования', async () => {
  const { admin, orgId, f, plan } = await setup();
  await setSetting('cc1.org_ids', [orgId, f.orgB.orgId]);
  const other = f.orgB.orgId;
  await pools.root.query("update hdu_organizations set category='A' where org_id=$1", [other]);
  const preview = await previewCampaign(admin, { ...plan, mode: 'silent', daily: true }, incomingContactsTx);
  expect(preview.rows.some((r) => r.orgId === other)).toBe(true);
  await changeCampaign(admin, { id: preview.id, kind: 'launch', version: 1 }, incomingContactsTx);
  const now = new Date(Date.now() + 32 * 86400000);
  const run = () => runDailyCampaigns({ type: 'system', job: 'care.evaluate' }, now, incomingContactsTx);
  await setSetting('cc1.campaigns', false);
  await run();
  expect((await contactBoard(admin, { orgId: other })).tasks).toHaveLength(0);
  await setSetting('cc1.campaigns', true);
  await Promise.all([run(), run()]);
  const tasks = (await contactBoard(admin, { orgId: other })).tasks;
  expect(tasks).toHaveLength(1);
  const bind = {
    kind: 'setPerson',
    id: tasks[0]!.taskId,
    version: tasks[0]!.version,
    orgId: other,
    commandId: randomUUID(),
    personId: f.bUser.userId,
  };
  await expect(contactCommand(admin, { ...bind, personId: f.aUser.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  const result = await contactCommand(admin, bind);
  expect(await contactCommand(admin, bind)).toEqual(result);
  await expect(contactCommand(admin, { ...bind, version: result.version, commandId: randomUUID() })).rejects.toMatchObject({
    code: 'changed',
  });
  expect((await contactBoard(admin, { orgId: other })).tasks[0]?.personId).toBe(f.bUser.userId);
});

test('П05, П12. Ежедневный отбор с пустым первым списком сохраняет версию сценария', async () => {
  const { admin, care, orgId, plan } = await setup();
  const goal = 'check';
  const scriptId = await editScript(care, {
    kind: 'draft',
    goal,
    steps: flowFor(goal),
    scope: { channel: 'phone', direction: 'out', category: 'A', line: 'care' },
  });
  const publish = { kind: 'publish', goal, scriptId };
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
  await pools.root.query("update hdu_organizations set category='A' where org_id=$1", [orgId]);
  const preview = await previewCampaign(admin, { ...plan, scriptId, daily: true, mode: 'silent' }, incomingContactsTx);
  const id = preview.id;
  await changeCampaign(admin, { id, version: 1, kind: 'launch' }, incomingContactsTx);
  await runDailyCampaigns({ type: 'system', job: 'care.evaluate' }, new Date(Date.now() + 32 * 86400000), incomingContactsTx);
  const [task] = (await contactBoard(care, { orgId })).tasks;
  expect(task?.campaignId).toBe(id);
  await editScript(admin, { ...publish, kind: 'revoke' });
  await setSetting('cc1.dial', true);
  let sent = false;
  const adapter = {
    prepare: async () => async () => {
      sent = true;
      return { ok: true };
    },
  };
  await expect(
    dialForTask(care, { orgId, taskId: task!.taskId, version: 1, commandId: randomUUID() }, adapter, async () => new Set()),
  ).rejects.toMatchObject({ code: 'changed' });
  expect(sent).toBe(false);
});

test('П30. Выключение кампаний во время подготовки останавливает набор до резерва', async () => {
  const { admin, care, orgId, plan } = await setup();
  const { id } = await previewCampaign(admin, { ...plan, ids: [orgId] });
  await changeCampaign(admin, { id, version: 1, kind: 'launch' });
  const [task] = (await contactBoard(care, { orgId })).tasks;
  await setSetting('cc1.dial', true);
  let sent = false;
  const adapter = {
    prepare: async () => {
      await setSetting('cc1.campaigns', false);
      return async () => {
        sent = true;
        return { ok: true };
      };
    },
  };
  await expect(
    dialForTask(care, { orgId, taskId: task!.taskId, version: 1, commandId: randomUUID() }, adapter),
  ).rejects.toMatchObject({ code: 'forbidden' });
  expect(sent).toBe(false);
  expect((await contactBoard(care, { orgId })).tasks[0]).toMatchObject({ dialId: null, version: 1 });
});

test('П14. Фильтры очереди и независимые предупреждения до срока и после него', async () => {
  const { admin, f, orgId, plan } = await setup();
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const due = day + 'T15:00:00+05:00';
  await pools.root.query("update hdu_organizations set category='B' where org_id=$1", [orgId]);
  const draft = await previewCampaign(admin, { ...plan, ids: [orgId], due, warningMinutes: 30, contactLanguage: 'uz' });
  await changeCampaign(admin, { kind: 'launch', id: draft.id, version: 1 });
  const query = { day, category: 'B', contactLanguage: 'uz', campaignId: draft.id };
  const [task] = (await contactBoard(admin, query)).tasks;
  expect(task).toMatchObject({ ownerId: f.care.userId, warningMinutes: 30 });
  for (const change of [{ day: '2001-01-01' }, { contactLanguage: 'ru' }, { category: 'A' }, { result: 'missed' }])
    expect((await contactBoard(admin, { ...query, ...change })).tasks).toHaveLength(0);
  const tick = (minutes: number) =>
    runContactDue({ type: 'system', job: 'care.due' }, new Date(Date.parse(due) + minutes * 60000), async () => null);
  const notices = async (reason: string) =>
    (
      await pools.root.query(
        "select user_id from hdn_notifications where kind='care_reminder' and payload->>'taskId'=$1 and payload->>'reason'=$2",
        [task!.taskId, reason],
      )
    ).rows.map((r) => r.user_id);
  await tick(-31);
  expect(await notices('upcoming')).toEqual([]);
  await Promise.all([tick(-30), tick(-30)]);
  expect(await notices('upcoming')).toEqual([f.care.userId]);
  await tick(1);
  await tick(2);
  expect(await notices('contact')).toEqual(expect.arrayContaining([f.care.userId, f.adminStaff.userId]));
  expect((await notices('contact')).filter((id) => id === f.care.userId)).toHaveLength(1);
});

test('П03, П08. Повтор автосохранения возвращает одну версию, одновременная правка другой вкладки отклонена', async () => {
  const { care, orgId } = await setup();
  const contact = await contactCommand(care, { kind: 'start', channel: 'phone', orgId, goal: 'help', commandId: randomUUID() });
  const save = { ...contact, kind: 'save', commandId: randomUUID(), orgId, path: [], checked: ['hello'] };
  const repeat = await Promise.all([contactCommand(care, save), contactCommand(care, save)]);
  expect(repeat[0]).toEqual(repeat[1]);
  const edits = await Promise.allSettled(
    [[], ['hello', 'identity']].map((checked) => contactCommand(care, { ...save, version: 2, checked, identityMethod: checked.length ? 'manual' : undefined, commandId: randomUUID() })),
  );
  expect(edits.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(edits.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'changed' } });
  expect((await contactBoard(care, { id: contact.id })).contacts[0]?.version).toBe(3);
});

test('CC1.17-20. История шага, обязательный способ, несколько обещаний без повторов и личная сводка', async () => {
  const { admin, care, f, orgId, plan } = await setup();
  const ref = await contactCommand(care, { kind: 'start', channel: 'phone', goal: 'help', orgId, commandId: randomUUID() });
  const save = { kind: 'save', orgId, ...ref, path: ['yes'], checked: ['identity'], commandId: randomUUID(),
    capture: { key: 'start', text: 'Учебное значение', skip: '' } };
  await expect(contactCommand(care, save)).rejects.toMatchObject({ code: 'invalid_input' });
  const saved = await contactCommand(care, { ...save, identityMethod: 'manual', recording: 'told' });
  const finish = { kind: 'finish', ...saved, orgId, commandId: randomUUID(), summary: 'Итог',
    outcome: 'callback', reason: 'Позже', promise: 'Позвонить', due: plan.due,
    actions: [{ note: 'Отправить пример', ownerId: care.actor.userId, due: plan.due }] };
  const result = await contactCommand(care, finish);
  expect(await contactCommand(care, finish)).toEqual(result);
  const board = await contactBoard(admin, { id: ref.id });
  expect(board.contacts[0]?.answers.entries?.[0]?.answer).toBe('Учебное значение');
  expect(board.tasks).toHaveLength(2);
  const people = [f.aUser.userId, f.aAdmin.userId];
  for (const personId of people) {
    await contactCommand(admin, { kind: 'create', orgId, goal: 'check', personId, note: 'Проверить',
      due: plan.due, ownerId: care.actor.userId, commandId: randomUUID() });
  }
  for (const personId of people) {
    const personal = await contactBoard(admin, { orgId, personId });
    expect(personal.tasks.map(t => t.personId)).toEqual([personId]);
    expect(personal.contacts).toEqual([]);
  }
});

test('CC1. Личный лимит принимается только для сотрудника команды и в пределах от 1 до 100', async () => {
  const { admin, care, orgId, plan } = await setup();
  const owner = care.actor.userId;
  const draft = (capacities: Record<string, number>) => previewCampaign(admin, { ...plan, ids: [orgId], capacities });
  for (const invalid of [{ other: 1 }, { [randomUUID()]: 1 }, { [owner]: 0 }, { [owner]: 101 }]) {
    await expect(draft(invalid)).rejects.toMatchObject({ code: 'invalid_input' });
  }
  for (const limit of [1, 100]) {
    const { id } = await draft({ [owner]: limit });
    const [campaign] = await listCampaigns(admin, 0, id);
    expect(campaign?.forecast).toMatchObject([{ id: owner, limit, added: 1 }]);
  }
});

test('CC1. Дни прогноза меняются в полночь по Ташкенту или по выбранной зоне кампании', async () => {
  const { admin, care, orgId, plan, f } = await setup();
  const owner = care.actor.userId;
  const window = { zone: 'UTC', from: '00:00', until: '23:59', days: [0, 1, 2, 3, 4, 5, 6] };
  for (const [zone, before, midnight] of [
    [undefined, '2099-05-10T18:58:00Z', '2099-05-10T19:00:00Z'],
    [window, '2099-05-10T23:58:00Z', '2099-05-11T00:00:00Z'],
  ] as const) {
    const csv = [
      'organization,contact,goal,due',
      [orgId, f.aUser.userId, plan.goal, before].join(','),
      [orgId, f.aAdmin.userId, plan.goal, midnight].join(','),
    ].join('\n');
    const { id } = await previewCampaign(admin, { ...plan, csv, window: zone, due: '2099-05-12T12:00:00Z' });
    const [campaign] = await listCampaigns(admin, 0, id);
    expect(campaign?.daily).toEqual([
      { day: '2099-05-10', owner, count: 1 },
      { day: '2099-05-11', owner, count: 1 },
    ]);
  }
});

test('CC1.21-22. Личный лимит, прогноз и остановка повтора по настройке кампании', async () => {
  const { admin, care, orgId, plan } = await setup();
  const due = new Date(plan.due);
  due.setUTCHours(21, 0, 0, 0);
  const input = { ...plan, due: due.toISOString(), ids: [orgId], priority: 8, hours: 48, attempts: 1, capacities: { [care.actor.userId]: 1 } };
  await expect(previewCampaign(admin, { ...input, hours: 1 })).rejects.toMatchObject({ code: 'invalid_input' });
  const draft = await previewCampaign(admin, input);
  const [campaign] = await listCampaigns(admin, 0, draft.id);
  expect(campaign?.forecast).toMatchObject([{ limit: 1, added: 1 }]);
  // В 21:00 UTC в Ташкенте уже следующий день.
  const nextDay = new Date(due.getTime() + 86_400_000).toISOString().slice(0, 10);
  expect(campaign?.daily).toEqual([{ day: nextDay, owner: care.actor.userId, count: 1 }]);
  await changeCampaign(admin, { kind: 'launch', id: draft.id, version: 1 });
  const [task] = (await contactBoard(care, { orgId })).tasks;
  await contactCommand(care, { kind: 'attempt', id: task!.taskId, version: task!.version, orgId,
    outcome: 'busy', reason: 'Занято', commandId: randomUUID() });
  expect((await contactBoard(care, { orgId })).tasks[0]?.status).toBe('verify');
  const yesterday = new Date(Date.now()-86400000).toISOString().slice(0,10);
  const period = {from:yesterday,to:nextDay,campaignId:draft.id,orgId,ownerId:care.actor.userId};
  const result = await contactReport(admin,period);
  expect(result.campaigns).toMatchObject([{id:draft.id, verify:1, onTime:0}]);
  expect(result.byCampaign).toMatchObject([{id:draft.id, verify:1, plan:0, calls:1, reach:0}]);
  expect(result.members).toMatchObject([{id:care.actor.userId, tasks:1, calls:1, quality:null}]);
  expect(result.calls).toMatchObject([{id:task!.taskId, campaignId:draft.id, reached:false}]);
  const earlier = await contactReport(admin,{...period, to:new Date(Date.now()+86400000).toISOString().slice(0,10)});
  expect(earlier.calls).toHaveLength(1);
  expect(earlier.tasks).toHaveLength(0);
  expect(earlier.byCampaign).toMatchObject([{id:draft.id, tasks:0, plan:null, reach:0}]);
  const other = await previewCampaign(admin,{...plan, ids:[orgId]});
  expect((await exportContacts(admin,{...period,campaignId:other.id})).split('\r\n')).toHaveLength(1);
  expect((await exportContacts(admin,period)).split('\r\n')).toHaveLength(3);
  await expect(contactReport(care,period)).rejects.toMatchObject({code:'forbidden'});
});

test('CC1.18. Сообщение подтверждает договорённость только в своей переписке и с собственным авторством', async () => {
  const { care, f, orgId } = await setup();
  const ticketId = f.tickets.aOrg.ticketId;
  const ref = await contactCommand(care, { orgId, channel:'chat', ticketId, kind:'start', goal:'help', commandId: randomUUID() });
  const { rows } = await pools.root.query(
    `insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal,source)
     select $1,$2,$3,'staff','Договорились на завтра',n=2,'staff' from generate_series(1,2) n returning message_id`,
    [orgId,ticketId,care.actor.userId],
  );
  const save = { ...ref, orgId, kind:'save', commandId:randomUUID(), path:[], checked:[] };
  await expect(contactCommand(care, { ...save, agreementMessage:rows[1].message_id })).rejects.toMatchObject({code:'invalid_input'});
  await contactCommand(care, { ...save, agreementMessage:rows[0].message_id });
  const board = await contactBoard(care,{id:ref.id});
  expect(board.messages.map(m=>m.id)).toEqual([rows[0].message_id]);
  expect(board.contacts[0]?.answers.checked).toEqual(['agreement']);
});

test('CC1.29-32. Подтверждение, открытый вопрос и исполнение без звонка', async () => {
  const { care, admin, orgId, plan,f } = await setup();
  const ref = await contactCommand(care, { kind: 'start', channel:'chat',ticketId:f.tickets.aOrg.ticketId, orgId, goal:'help',commandId:randomUUID() });
  const progress = { path:['yes','done'], identityMethod:'manual', checked:['hello','identity','history','purpose','result','confirmation','followup','agreement','survey'] };
  const finish = { ...ref, kind:'finish', orgId, outcome:'resolved', summary:'Настроено', commandId:randomUUID() };
  await expect(contactCommand(care,{...finish, progress})).rejects.toMatchObject({code:'invalid_input'});
  const confirmed = {...progress,feedback:'confirmed',questions:'Как получить инструкцию?'};
  await expect(contactCommand(care,{...finish,progress:confirmed})).rejects.toMatchObject({code:'invalid_input'});
  await contactCommand(care,{...finish,progress:confirmed, actions:[{note:'Передать инструкцию',ownerId:care.actor.userId,due:plan.due}]});
  const [task] = (await contactBoard(admin,{id:ref.id})).tasks;
  const cmd={orgId,kind:'fulfil',id:task!.taskId,version:task!.version,reason:'Инструкция передана',commandId:randomUUID()};
  const done = await contactCommand(care,cmd);
  expect(await contactCommand(care,cmd)).toEqual(done);
  expect((await contactBoard(admin,{taskId:task!.taskId})).tasks[0]).toMatchObject({status:'done',attempts:0,contactId:ref.id});
  const report=await contactReport(admin,{orgId,from:new Date(Date.now()-86400000).toISOString().slice(0,10),
    to:new Date(Date.now()+55*86400000).toISOString().slice(0,10)});
  expect(report.operations).toMatchObject({promises:1,kept:100});
  expect(report.tasks).toHaveLength(0);
  expect(report.calls).toHaveLength(0);
  expect(report.promises[0]?.id).toBe(ref.id);
});

test('CC1.34. Индивидуальный срок за границей кампании исключён', async () => {
  const {admin,orgId,plan,f}=await setup();
  const draft=await previewCampaign(admin,{...plan,ids:[], ends:plan.due,
    csv:'organization,contact,goal,due\n'+[orgId,f.aUser.userId,plan.goal,new Date(+new Date(plan.due)+60000).toISOString()].join(',')});
  expect(draft.rows[0]?.reason).toBe('deadline');
});

test('CC1.34. Два адресата и повтор первого в одной организации', async () => {
  const {admin,orgId,plan,f}=await setup();
  const people=[f.aUser.userId,f.aAdmin.userId];
  const csv=['organization,contact,goal,due',...[...people,people[0]].map(id=>[orgId,id,plan.goal,plan.due].join(','))].join('\n');
  const draft=await previewCampaign(admin,{...plan,csv});
  expect(draft.rows.map(r=>r.reason)).toEqual(['ready','ready','duplicate']);
  await changeCampaign(admin,{id:draft.id,kind:'launch',version:1});
  const tasks=(await contactBoard(admin,{orgId})).tasks;
  expect(tasks.map(t=>t.personId).sort()).toEqual(people.sort());
  expect((await previewCampaign(admin,{...plan,csv})).rows.every(r=>r.reason!=='ready')).toBe(true);
});

test('CC1.35. Запрет адресата нельзя обойти заменой цели, другие адресаты разрешены',async()=>{
  const {f,orgId,admin,plan}=await setup();
  await changeConsent(admin,{kind:'block',goal:plan.goal,orgId,reason:'По просьбе',scope:'person',target:f.aUser.userId,commandId:randomUUID()});
  const task={kind:'create',orgId,goal:'help',note:'Помощь',due:plan.due,commandId:randomUUID()};
  await expect(contactCommand(admin,{...task,personId:f.aUser.userId})).rejects.toMatchObject({code:'forbidden'});
  await expect(contactCommand(admin,{...task,personId:f.aAdmin.userId})).resolves.toMatchObject({version:1});
  await changeConsent(admin,{kind:'block',goal:plan.goal,orgId,reason:'Все звонки',scope:'all',commandId:randomUUID()});
  await expect(contactCommand(admin,{...task,commandId:randomUUID(),personId:f.aAdmin.userId})).rejects.toMatchObject({code:'forbidden'});
});

test('CC1.34. Контроль выбирает решённое обращение, при отсутствии данных о продлении задание не появляется',async()=>{
  const {f,admin,care,plan,orgId}=await setup();
  const ref=await contactCommand(care,{kind:'start',channel:'chat',goal:'help',orgId,ticketId:f.tickets.aOrg.ticketId,commandId:randomUUID()});
  await contactCommand(care,{...ref,orgId,kind:'finish',outcome:'resolved',summary:'Устранено',commandId:randomUUID(),
    progress:{path:['yes','done'],checked:['identity','hello','purpose','history','agreement','result','confirmation','survey','followup'],feedback:'confirmed',identityMethod:'account'}});
  expect((await previewCampaign(admin,{...plan,mode:'control'})).rows).toContainEqual(expect.objectContaining({orgId,reason:'ready'}));
  expect((await previewCampaign(admin,{...plan,mode:'renewal',goal:'renew'})).rows.some(r=>r.reason==='ready')).toBe(false);
});

test('CC1.32. Следующий звонок не стирает источник дополнительного обещания из отчёта',async()=>{
  const {admin,care,orgId,plan,f}=await setup();
  const open=await contactCommand(care,{kind:'start',channel:'chat',goal:'help',orgId,ticketId:f.tickets.aOrg.ticketId,commandId:randomUUID()});
  const progress={path:['yes','done'],identityMethod:'account',feedback:'confirmed',
    checked:['identity','hello','purpose','history','agreement','result','confirmation','survey','followup']};
  const finish={kind:'finish',outcome:'resolved',summary:'Готово',orgId,progress};
  await contactCommand(care,{...finish,...open,commandId:randomUUID(),
    actions:[{phone:true,note:'Перезвонить',due:plan.due,ownerId:care.actor.userId}]});
  const [task]=(await contactBoard(care,{id:open.id})).tasks;
  await pools.root.query("update hdt_contact_tasks set due_on=now()-interval '1 minute' where task_id=$1",[task!.taskId]);
  const next=await contactCommand(care,{kind:'start',channel:'phone',goal:'help',orgId,taskId:task!.taskId,commandId:randomUUID()});
  await contactCommand(care,{...finish,...next,commandId:randomUUID()});
  const report=await contactReport(admin,{orgId,from:new Date(Date.now()-86400000).toISOString().slice(0,10),
    to:new Date(Date.now()+55*86400000).toISOString().slice(0,10)});
  expect(report.promises).toMatchObject([{id:open.id,taskId:task!.taskId,status:'done'}]);
  expect(report.calls).toHaveLength(1);
  expect((await contactBoard(admin,{taskId:task!.taskId})).tasks[0]).toMatchObject({originId:open.id,contactId:next.id});
});

test('CC1.35. При смене адресата запрет остаётся на номере внутри организации', async () => {
  const { f, orgId, admin, plan } = await setup();
  const a = f.aUser.userId, b = f.aAdmin.userId;
  const phone = '+10000000001';
  const set = (userId: string, value: string) => setMemberPhone(admin, { orgId, userId, phone: value });
  await set(a, phone);
  const block = { kind: 'block', goal: plan.goal, orgId, reason: 'По просьбе', scope: 'number', target: a, commandId: randomUUID() };
  await changeConsent(admin, block);
  await set(a, '+10000000002');
  await set(b, phone);
  await changeConsent(admin, block);
  const csv = ['organization,contact,goal,due', ...[a, b].map(id => [orgId, id, plan.goal, plan.due].join(','))].join('\n');
  const draft = await previewCampaign(admin, { ...plan, csv });
  expect(draft.rows.map(r => r.reason)).toEqual(['ready', 'blocked']);
  const task = { kind: 'create', orgId, goal: 'help', note: 'Уточнить', due: plan.due, commandId: randomUUID() };
  await expect(contactCommand(admin, { ...task, personId: b })).rejects.toMatchObject({ code: 'forbidden' });
  const blocks = (await contactBoard(admin, { orgId })).blocks;
  expect(blocks).toHaveLength(1);
  expect(JSON.stringify(blocks)).not.toContain(phone);
  expect(blocks[0]).not.toHaveProperty('numberKey');
  await changeConsent(admin, { ...block, kind: 'release', refusalId: blocks[0]!.id, commandId: randomUUID() });
  await contactCommand(admin, { ...task, personId: b });
});
