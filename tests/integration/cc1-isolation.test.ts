import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { runSearchSync } from '@/modules/hdc/api';
import { createStubSearch, setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import { listNotifications } from '@/modules/hdn/api/notifications';
import { listTickets } from '@/modules/hdt/api';
import { listQueue } from '@/modules/hdt/api/agent';
import { canChooseParticipant, contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { contactReport, exportContacts } from '@/modules/hdt/api/contact-report';
import { registerSearch } from '@/worker/search';
import { clientCtx, staffCtx } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { pools, system } from './helpers/db';
import { setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();
registerSearch();

test('П28. Снятие организации с пилота закрывает старые ссылки, поиск, счётчики и экспорт', async ({ onTestFinished }) => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  const first = f.orgA.orgId;
  const second = f.orgB.orgId;
  await setSetting('cc1.enabled', true);
  await setSetting('cc1.org_ids', [first, second]);
  const marker = 'Учебнаяприватность';
  const due = new Date(Date.now() + 86400000).toISOString();
  async function record(orgId: string, ticketId: string) {
    const ref = await contactCommand(care, { kind: 'start', commandId: randomUUID(), channel: 'chat', goal: 'help', orgId, ticketId });
    const finish = {
      ...ref, orgId, kind: 'finish', commandId: randomUUID(), outcome: 'callback',
      summary: marker, promise: marker, reason: marker, due,
    };
    const result = await contactCommand(care, finish);
    expect(await contactCommand(care, finish)).toEqual(result);
    const board = await contactBoard(admin, { id: ref.id });
    expect(board.tasks).toHaveLength(1);
    return { contact: ref.id, task: board.tasks[0]!.taskId };
  }
  const a = await record(first, f.tickets.aOrg.ticketId);
  const b = await record(second, f.tickets.bOrg.ticketId);
  expect(await canChooseParticipant(care, second)).toBe(true);
  const number = 'SUP-' + f.tickets.bOrg.number;
  const byNumber = await contactBoard(care, { search: number });
  expect(byNumber.contacts.map(c => c.contactId)).toEqual([b.contact]);
  expect(byNumber.tasks.map(t => t.taskId)).toEqual([b.task]);
  const notices = (await listNotifications(care.actor, {})).filter((n) => n.kind === 'care_reminder');
  expect(notices.map((n) => n.payload)).toEqual(expect.arrayContaining([
    { taskId: a.task, reason: 'assigned' }, { taskId: b.task, reason: 'assigned' },
  ]));
  for (const actor of [f.aUser.actor, f.bUser.actor, f.l1.actor])
    expect((await listNotifications(actor, {})).filter((n) => n.kind === 'care_reminder')).toHaveLength(0);

  const stub = createStubSearch();
  setSearchForTests(stub, stub);
  setSearchKeysForTests({ client: 'client-key-0000000001', staff: 'staff-key-00000000002' });
  onTestFinished(() => {
    setSearchForTests(null);
    setSearchKeysForTests(null);
  });
  await pools.root.query("update hdt_tickets set title='Учебныйзаголовок' where ticket_id=$1", [f.tickets.aOrg.ticketId]);
  await runSearchSync(system, stub);
  const client = await clientCtx(f.aUser);
  expect((await listTickets(client, { q: 'Учебныйзаголовок' })).items.map((t) => t.number)).toContain(f.tickets.aOrg.number);
  expect((await listTickets(client, { q: marker })).items).toEqual([]);
  expect((await listQueue(staffCtx(f.l1), { queue: 'all', sort: 'updated', q: marker })).items).toEqual([]);

  await setSetting('cc1.org_ids', [first]);
  await expect(contactBoard(care, { id: b.contact })).rejects.toMatchObject({ code: 'not_found' });
  expect((await contactBoard(care, { taskId: b.task })).tasks).toEqual([]);
  expect(await canChooseParticipant(care, second)).toBe(false);
  const hidden = await contactBoard(care, { search: number });
  expect([hidden.contacts, hidden.tasks, hidden.callbacks]).toEqual([[], [], []]);
  const period = { from: new Date(Date.now() - 86400000).toISOString().slice(0, 10), to: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) };
  const report = await contactReport(admin, period);
  expect(report.operations).toMatchObject({ promises: 1, pairs: 1 });
  const csv = await exportContacts(admin, period);
  expect(csv).toContain(a.task);
  for (const secret of [b.task, b.contact, second, marker]) expect(csv).not.toContain(secret);
});
