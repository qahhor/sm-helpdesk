import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { contactBoard, contactCommand, checks } from '@/modules/hdt/api/contacts';
import { changeCare, configureCare, openCare } from '@/modules/hdt/api/client-care';
import { contactCallChecks } from '@/modules/hdh/api/contact-calls';
import { orgTimeline } from '@/modules/hdh/api/timeline';
import { staffCtx } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { channelAccount, seedCall } from './helpers/history';
import { setSetting } from './helpers/recordings';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();

async function setup() {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  const orgId = f.orgA.orgId;
  await setPilotOrg(admin, { orgId, pilot: true });
  await setSetting('cc1.enabled', true);
  await configureCare(admin, { enabled: true, ownerId: f.care.userId });
  const row = await openCare(care, { orgId, commandId: randomUUID(), reason: 'leaving', note: 'Учебное дело' });
  return { f, admin, care, orgId, row };
}
const future = () => new Date(Date.now() + 86400000).toISOString();

test('П15. Недозвон не снимает срок RET1, явная связь подтверждает контакт один раз', async () => {
  const { orgId, care, row } = await setup();
  const start = () => contactCommand(care, { kind: 'start', goal: 'risk', channel: 'phone', orgId, commandId: randomUUID() });
  const link = { caseId: row.caseId, version: row.version, nextOn: future(), reason: 'product' };
  const missed = {
    ...(await start()),
    orgId,
    commandId: randomUUID(),
    kind: 'finish',
    outcome: 'missed',
    summary: 'Недозвон',
    reason: 'Нет ответа',
    care: link,
  };
  await contactCommand(care, missed);
  await contactCommand(care, missed);
  const [pending] = (await contactBoard(care, { orgId })).cases;
  expect(pending).toMatchObject({ contactedOn: null, contactDueOn: row.contactDueOn, version: row.version + 1 });
  const history = async () => (await orgTimeline(care, orgId, { kind: 'care' }))!.rows[0];
  expect(await history()).toMatchObject({ id: row.caseId, contactId: missed.id, due: row.contactDueOn });
  const finish = {
    ...(await start()),
    orgId,
    commandId: randomUUID(),
    kind: 'finish',
    outcome: 'resolved',
    summary: 'Обсудили риск',
    progress: { path: ['yes', 'done'], checked: checks },
    care: link,
  };
  await expect(contactCommand(care, finish)).rejects.toMatchObject({ code: 'changed' });
  expect((await contactBoard(care, { id: finish.id })).contacts[0]?.status).toBe('open');
  finish.care.version = pending!.version;
  await Promise.all([contactCommand(care, finish), contactCommand(care, finish)]);
  const board = await contactBoard(care, { orgId });
  expect(board.tasks).toHaveLength(0);
  expect(board.cases[0]).toMatchObject({ status: 'working', reasonCode: 'product', version: row.version + 2 });
  expect(await history()).toMatchObject({ contactId: finish.id, due: new Date(link.nextOn) });
  await setSetting('cc1.enabled', false);
  expect((await history())?.contactId).toBeNull();
  const now = new Date();
  const review = await changeCare(
    care,
    { caseId: row.caseId, version: row.version + 2, kind: 'done', note: 'Проверка', commandId: randomUUID() },
    now,
  );
  expect(+review.nextDueOn!).toBe(+now + 168 * 3600000);
});

test('П15. Отключение RET1 запрещает запись из старой формы', async () => {
  const { orgId, admin, care, row } = await setup();
  const ref = await contactCommand(care, { kind: 'start', orgId, goal: 'risk', channel: 'phone', commandId: randomUUID() });
  await configureCare(admin, { enabled: false, ownerId: null });
  await expect(
    contactCommand(care, {
      ...ref,
      kind: 'finish',
      orgId,
      commandId: randomUUID(),
      outcome: 'missed',
      reason: 'Нет ответа',
      summary: 'Учебный пример',
      care: { caseId: row.caseId, version: row.version, reason: 'unknown', nextOn: future() },
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  expect((await contactBoard(care, { id: ref.id })).contacts[0]?.status).toBe('open');
});

test('П17. Очередь перезвона использует срок обращения и только состоявшийся исходящий после пропуска', async () => {
  const { f, orgId, care } = await setup();
  const ticketId = f.tickets.aOrg.ticketId;
  await pools.root.query(
    "update hdt_tickets set callback_sla_on=now()-interval '1 minute', first_responded_on=null where ticket_id=$1",
    [ticketId],
  );
  const board = () => contactBoard(care, { orgId });
  expect((await board()).callbacks.map((c) => c.ticketId)).toEqual([ticketId]);
  const caller = await contactCallChecks(care);
  const accountId = await channelAccount('pbx');
  for (const [minutesAgo, duration] of [
    [10, 50],
    [0, 0],
    [0, 15],
  ] as const) {
    const callId = await seedCall({ accountId, number: '+998901110301', orgId, ticketId, minutesAgo, userId: f.aUser.userId });
    await pools.root.query("update hdh_calls set direction='out',staff_user_id=$2,duration_s=$3 where call_id=$1", [
      callId,
      care.actor.userId,
      duration,
    ]);
    const start = { kind: 'start', commandId: randomUUID(), orgId, channel: 'phone', goal: 'callback', ticketId, callId };
    await contactCommand(care, start, caller.answered);
    await contactCommand(care, start, caller.answered);
    expect((await board()).callbacks).toHaveLength(duration && !minutesAgo ? 0 : 1);
  }
  expect((await board()).tasks).toHaveLength(0);
});

test('П15. Недозвоны в разные дни не переносят 24 часа, закрывает только администратор', async () => {
  const { row, admin, care } = await setup();
  const at = (hours: number) => new Date(+row.contactDueOn + (hours - 24) * 3600000);
  let version = row.version;
  const exception = () => ({
    kind: 'exception',
    caseId: row.caseId,
    version,
    commandId: randomUUID(),
    outcome: 'unreachable',
    note: 'Связаться не удалось',
  });
  for (const hour of [1, 25, 49]) {
    const command = {
      caseId: row.caseId, kind: 'attempt', version, commandId: randomUUID(), channel: 'phone', nextOn: at(hour + 24),
    };
    const changed = await changeCare(care, command, at(hour));
    expect(changed.contactDueOn).toEqual(row.contactDueOn);
    expect(changed.contactedOn).toBeNull();
    expect((await changeCare(care, command, at(hour))).version).toBe(changed.version);
    version = changed.version;
    if (hour < 49) await expect(changeCare(admin, exception(), at(hour + 1))).rejects.toMatchObject({ code: 'invalid_input' });
  }
  await expect(changeCare(care, exception(), at(50))).rejects.toMatchObject({ code: 'forbidden' });
  expect(await changeCare(admin, exception(), at(50))).toMatchObject({ outcomeCode: 'unreachable', status: 'closed' });
});
