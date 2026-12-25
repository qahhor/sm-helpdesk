import { beforeEach, expect, test } from 'vitest';
import { countStaffTickets, releaseStaffTickets, releaseBlockedStaffTickets } from '@/modules/hdt/api/staff-release';
import { changeStaffRole, setStaffState } from '@/modules/hdu/api';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// HDT2, Б22 (часть Ж, вопрос 3): блокировка снимает сотрудника с открытых обращений, они ждут в очереди своей линии.
// Смена роли снимает только с обращений линии, которую новая роль не ведёт. Решённые и закрытые не трогаются.

const TICK = { type: 'system', job: 'tickets.minute' } as const;
let f: Fixture;
let who: Awaited<ReturnType<typeof staffWithRole>>;
beforeEach(async () => {
  f = await seedTwoOrgs();
  who = await staffWithRole('agent_l2');
  await pools.root.query(`update hdt_tickets set assignee_id = $1, queue = 'l1', status = 'in_progress' where ticket_id = $2`, [who.userId, f.tickets.aOrg.ticketId]);
  await pools.root.query(`update hdt_tickets set assignee_id = $1, queue = 'l2', status = 'waiting_customer' where ticket_id = $2`, [who.userId, f.tickets.aMine.ticketId]);
  await pools.root.query(`update hdt_tickets set assignee_id = $1, queue = 'l2', status = 'resolved', resolved_on = now(), resolution_type = 'solved' where ticket_id = $2`, [who.userId, f.tickets.bOrg.ticketId]);
});
const row = (ticketId: string) => pools.root.query(`select assignee_id, queue, status from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);
const history = (ticketId: string) => pools.root.query(`select actor_type, payload, is_internal from hdt_ticket_events where ticket_id = $1 and kind = 'assignee' order by created_on`, [ticketId]).then((r) => r.rows);

test('блокировка: открытые обращения без исполнителя в своей очереди, событие и журнал; решённое не тронуто', async () => {
  const admin = staffCtx(f.adminStaff);
  expect(await countStaffTickets(admin, { userId: who.userId })).toBe(2);
  await setStaffState(admin, { userId: who.userId, state: 'passive' });
  expect(await releaseStaffTickets(admin, { userId: who.userId })).toBe(2);
  expect(await row(f.tickets.aOrg.ticketId)).toEqual({ assignee_id: null, queue: 'l1', status: 'in_progress' });
  expect(await row(f.tickets.aMine.ticketId)).toEqual({ assignee_id: null, queue: 'l2', status: 'waiting_customer' });
  expect((await row(f.tickets.bOrg.ticketId)).assignee_id).toBe(who.userId);
  expect((await history(f.tickets.aOrg.ticketId)).at(-1)).toMatchObject({ actor_type: 'staff', is_internal: true, payload: { from: who.userId, to: null, toName: null, reason: 'staff_blocked' } });
  const audit = await pools.root.query(`select actor_id, diff from hdc_audit_log where action = 'ticket.assigned' and object_id = $1 order by created_on desc limit 1`, [f.tickets.aOrg.ticketId]);
  expect(audit.rows[0]).toMatchObject({ actor_id: f.adminStaff.userId, diff: { from: who.userId, to: null, reason: 'staff_blocked' } });
  // Повтор ничего не меняет.
  expect(await releaseStaffTickets(admin, { userId: who.userId })).toBe(0);
});

test('смена роли: снимаются только обращения линии, которую новая роль не ведёт', async () => {
  const admin = staffCtx(f.adminStaff);
  expect(await countStaffTickets(admin, { userId: who.userId, role: 'agent_l1' })).toBe(1);
  expect(await countStaffTickets(admin, { userId: who.userId, role: 'care' })).toBe(0);
  expect(await countStaffTickets(admin, { userId: who.userId, role: 'product' })).toBe(2);
  await changeStaffRole(admin, { userId: who.userId, role: 'agent_l1' });
  expect(await releaseStaffTickets(admin, { userId: who.userId })).toBe(1);
  expect((await row(f.tickets.aOrg.ticketId)).assignee_id).toBe(who.userId);
  expect((await row(f.tickets.aMine.ticketId)).assignee_id).toBeNull();
  expect((await history(f.tickets.aMine.ticketId)).at(-1)?.payload).toMatchObject({ reason: 'staff_role' });
});

test('действующий сотрудник своей линии: снимать нечего; не администратору отказ', async () => {
  expect(await releaseStaffTickets(staffCtx(f.adminStaff), { userId: who.userId })).toBe(0);
  await expect(releaseStaffTickets(staffCtx(f.l1), { userId: who.userId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(countStaffTickets(staffCtx(f.l1), { userId: who.userId })).rejects.toMatchObject({ code: 'forbidden' });
});

test('минутная задача снимает заблокированного, если снятие после блокировки сорвалось; действующих не трогает', async () => {
  expect(await releaseBlockedStaffTickets(TICK)).toBe(0);
  expect((await row(f.tickets.aOrg.ticketId)).assignee_id).toBe(who.userId);
  await pools.root.query(`update hdu_staff set state = 'passive' where user_id = $1`, [who.userId]);
  expect(await releaseBlockedStaffTickets(TICK)).toBe(2);
  expect((await row(f.tickets.aOrg.ticketId)).assignee_id).toBeNull();
  expect((await history(f.tickets.aOrg.ticketId)).at(-1)).toMatchObject({ actor_type: 'system', payload: { reason: 'staff_blocked' } });
  expect(await releaseBlockedStaffTickets(TICK)).toBe(0);
});
