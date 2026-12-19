import { randomUUID } from 'node:crypto';
import { test, expect } from 'vitest';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { changeCampaign, previewCampaign, runDailyCampaigns } from '@/modules/hdt/api/contact-campaigns';
import { changeConsent } from '@/modules/hdt/api/contact-consent';
import { exportContacts } from '@/modules/hdt/api/contact-report';
import { loadDraft } from '@/modules/hdt/api/agent-messages';
import { incomingContactsTx } from '@/modules/hdh/api/contact-calls';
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
  const approved = { ...insert, version: saved.version };
  await contactCommand(care, approved);
  const msg = await loadDraft(care, ticket.number);
  expect(msg?.internal).toBe(false);
  expect(msg?.body.length).toBeGreaterThan(0);
  await contactCommand(care, approved);
  expect((await loadDraft(care, ticket.number))?.body).toEqual(msg?.body);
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
