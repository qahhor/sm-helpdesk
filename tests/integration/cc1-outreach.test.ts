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
  const progress = { path: [], checked: ['identity'], draft: { ...draft, summary: 'Уточнение перед вставкой' } };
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
    progress: { ...progress, draft: last },
  });
  const next = (await contactBoard(staffCtx(f.adminStaff), { id: ref.id })).contacts[0]!;
  expect(next.answers.draft).toEqual(last);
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
  const { admin, f, orgId, plan } = await setup();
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
  expect((await contactBoard(admin, {})).tasks).toMatchObject([{ orgId, personId: f.aUser.userId }]);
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
