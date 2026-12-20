import { runContactDue } from '@/modules/hdt/api/contact-due';
import { randomUUID } from 'node:crypto';
import { test, expect } from 'vitest';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { changeCampaign, previewCampaign, runDailyCampaigns } from '@/modules/hdt/api/contact-campaigns';
import { changeConsent } from '@/modules/hdt/api/contact-consent';
import { exportContacts } from '@/modules/hdt/api/contact-report';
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
    [[], ['hello', 'identity']].map((checked) => contactCommand(care, { ...save, version: 2, checked, commandId: randomUUID() })),
  );
  expect(edits.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(edits.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'changed' } });
  expect((await contactBoard(care, { id: contact.id })).contacts[0]?.version).toBe(3);
});
