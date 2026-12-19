import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { postStaffMessage, getAgentTicket } from '@/modules/hdt/api';
import { contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { contactMessages } from '@/modules/hdt/api/contact-quality';
import { runContactDue } from '@/modules/hdt/api/contact-due';
import { callEndedTx } from '@/modules/hdh/api/contact-calls';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { channelsPerTest } from './helpers/channels';
import { setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();
async function setup() {
  const f = await seedTwoOrgs();
  const orgId = f.orgA.orgId;
  const admin = staffCtx(f.adminStaff),
    care = staffCtx(f.care);
  await setSetting('cc1.enabled', true);
  await setPilotOrg(admin, { orgId, pilot: true });
  return { admin, care, orgId, f };
}

test('П02. Внутренняя заметка не начинает разговор, повтор ответа сохраняет первый вопрос', async () => {
  const { care, orgId, f } = await setup();
  const { ticketId, number } = f.tickets.aOrg;
  await pools.root.query("update hdt_tickets set source='chat' where ticket_id=$1", [ticketId]);
  const post = async (internal: boolean) => {
    const seenVersion = (await getAgentTicket(care, number))!.version;
    expect(await postStaffMessage(care, { number, internal, body: 'Учебное уточнение', seenVersion })).toMatchObject({
      ok: true,
    });
  };
  await post(true);
  expect((await contactBoard(care, { orgId })).contacts).toHaveLength(0);
  await post(false);
  await post(false);
  const board = await contactBoard(care, { orgId });
  expect(board.contacts).toHaveLength(1);
  const { rows } = await pools.root.query(
    "select message_id from hdt_ticket_messages where ticket_id=$1 and author_type='client' and not is_internal order by created_on desc limit 1",
    [ticketId],
  );
  expect(board.contacts[0]?.answers.questionId).toBe(rows[0].message_id);
  expect(board.contacts[0]?.version).toBe(1);
  const thread = await contactMessages(care, board.contacts[0]!.contactId);
  expect(thread.messages.filter((m) => m.author === care.actor.userId)).toHaveLength(2);
  await pools.root.query('delete from hdt_contact_gates where ticket_id=$1', [ticketId]);
  const recover = () => runContactDue({ type: 'system', job: 'care.due' }, new Date(), callEndedTx);
  await Promise.all([recover(), recover()]);
  expect((await pools.root.query('select * from hdt_contact_gates where ticket_id=$1', [ticketId])).rowCount).toBe(1);
});

test('П03, П15, П30. Отключение обработчика и возврат задания неактивного сотрудника без потери срока', async () => {
  const { care, admin, orgId } = await setup();
  const due = new Date(Date.now() + 3600000);
  const task = await contactCommand(admin, {
    kind: 'create',
    commandId: randomUUID(),
    orgId,
    ownerId: care.actor.userId,
    goal: 'help',
    note: 'Проверить доступ',
    due: due.toISOString(),
  });
  const run = () => runContactDue({ type: 'system', job: 'care.due' }, new Date(), callEndedTx);
  await pools.root.query("update hdu_staff set state='passive' where user_id=$1", [care.actor.userId]);
  await expect(contactBoard(care, { orgId })).rejects.toMatchObject({ code: 'forbidden' });
  await setSetting('cc1.enabled', false);
  await run();
  await setSetting('cc1.enabled', true);
  expect((await contactBoard(admin, { orgId })).tasks[0]?.ownerId).toBe(care.actor.userId);
  await Promise.all([run(), run()]);
  const current = (await contactBoard(admin, { orgId })).tasks[0];
  expect(current).toMatchObject({ taskId: task.id, ownerId: null, attempts: 0, version: 2, initialDueOn: due, dueOn: due });
  const { rowCount } = await pools.root.query(
    "select user_id from hdn_notifications where user_id=$1 and payload->>'taskId'=$2 and payload->>'reason'='unassigned'",
    [admin.actor.userId, task.id],
  );
  expect(rowCount).toBe(1);
});
