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

test('П02, П03, П08. После финала новый вопрос открывает отдельный чат, отключение запрещает повтор', async () => {
  const { care, admin, f, orgId } = await setup();
  const { ticketId, number } = f.tickets.aOrg;
  await pools.root.query("update hdt_tickets set source='chat' where ticket_id=$1", [ticketId]);
  async function reply() {
    const seenVersion = (await getAgentTicket(care, number))!.version;
    expect(await postStaffMessage(care, { number, internal: false, body: 'Учебный ответ', seenVersion })).toMatchObject({
      ok: true,
    });
  }
  await reply();
  const board = () => contactBoard(admin, { orgId, ticketId });
  const first = (await board()).contacts[0]!;
  const finish = {
    kind: 'finish',
    id: first.contactId,
    orgId,
    commandId: randomUUID(),
    version: first.version,
    outcome: 'callback',
    summary: 'Позднее',
    promise: 'Помочь',
    reason: 'По просьбе',
    due: new Date(Date.now() + 86400000).toISOString(),
  };
  const saved = await contactCommand(care, finish);
  expect(await contactCommand(care, finish)).toEqual(saved);
  await reply();
  expect((await board()).contacts).toHaveLength(1);
  const question = await pools.root.query(
    "insert into hdt_ticket_messages (org_id,ticket_id,author_id,author_type,body,is_internal,source) values ($1,$2,$3,'client','Новый вопрос',false,'portal') returning message_id",
    [orgId, ticketId, f.aUser.userId],
  );
  await reply();
  const phone = await contactCommand(care, {
    kind: 'start',
    channel: 'phone',
    orgId,
    ticketId,
    goal: 'callback',
    commandId: randomUUID(),
  });
  const view = await board();
  expect(view.contacts).toHaveLength(3);
  expect(view.contacts.find((c) => c.status === 'open' && c.channel === 'chat')?.answers.questionId).toBe(
    question.rows[0].message_id,
  );
  expect(view.contacts.find((c) => c.channel === 'phone')?.contactId).toBe(phone.id);
  expect(view.tasks).toHaveLength(1);
  await pools.root.query("update hdu_staff set state='passive' where user_id=$1", [care.actor.userId]);
  await expect(contactCommand(care, finish)).rejects.toMatchObject({ code: 'forbidden' });
});

test('П08. Одновременная работа с двумя чатами сохраняет отдельные черновики и отметки', async () => {
  const { care, f, orgId } = await setup();
  const rows = [f.tickets.aOrg, f.tickets.aPrivate];
  const chats = await Promise.all(
    rows.map(({ ticketId }) =>
      contactCommand(care, { kind: 'start', orgId, ticketId, channel: 'chat', goal: 'help', commandId: randomUUID() }),
    ),
  );
  expect(chats[0]!.id).not.toBe(chats[1]!.id);
  await Promise.all(
    chats.map((ref, i) =>
      contactCommand(care, {
        ...ref,
        orgId,
        kind: 'save',
        commandId: randomUUID(),
        path: [],
        checked: i ? ['hello'] : [],
        draft: { summary: rows[i]!.title, promise: '', reason: '' },
      }),
    ),
  );
  for (const [i, ref] of chats.entries()) {
    const [current] = (await contactBoard(care, { id: ref.id })).contacts;
    expect(current).toMatchObject({
      ticketId: rows[i]!.ticketId,
      answers: { checked: i ? ['hello'] : [], draft: { summary: rows[i]!.title } },
    });
  }
});
