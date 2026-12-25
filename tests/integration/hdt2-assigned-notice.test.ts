import { beforeEach, expect, test } from 'vitest';
import { returnToL1, takeTicket, transferToL2 } from '@/modules/hdt/api';
import { assignTicket } from '@/modules/hdt/api/agent';
import { saveRule, setRuleEnabled } from '@/modules/hdw/api/rules';
import { staffCtx, staffWithRole } from './helpers/auth';
import { drainAutomation } from './helpers/automation';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// HDT2, часть Ж, вопрос 5: сотрудник узнаёт, что обращение назначили ему (коллега, правило, возврат со второй линии).
// Взял сам или исполнитель прежний: уведомления нет. Письма нет, как у ответа клиента.

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
});
const notices = (userId: string) =>
  pools.root.query(`select ticket_id, payload from hdn_notifications where user_id = $1 and kind = 'ticket_assigned' order by created_on`, [userId]).then((r) => r.rows);
const unassigned = (ticketId: string) => pools.root.query(`update hdt_tickets set assignee_id = null, queue = 'l1', status = 'in_progress' where ticket_id = $1`, [ticketId]);

test('назначил коллега: уведомление исполнителю, письма нет; повторное назначение на него же молчит', async () => {
  const t = f.tickets.aOrg;
  await unassigned(t.ticketId);
  await assignTicket(staffCtx(f.care), { number: t.number, assigneeId: f.l1.userId });
  expect(await notices(f.l1.userId)).toEqual([{ ticket_id: t.ticketId, payload: { number: t.number, title: t.title } }]);
  await assignTicket(staffCtx(f.care), { number: t.number, assigneeId: f.l1.userId });
  expect(await notices(f.l1.userId)).toHaveLength(1);
  expect(await notices(f.care.userId)).toEqual([]);
  expect((await pools.root.query(`select 1 from hdn_outbox where ticket_id = $1 and recipient_user_id = $2`, [t.ticketId, f.l1.userId])).rowCount).toBe(0);
});

test('взял себе или назначил себя: уведомления нет', async () => {
  const t = f.tickets.aOrg;
  await unassigned(t.ticketId);
  await takeTicket(staffCtx(f.l1), t.number);
  await unassigned(t.ticketId);
  await assignTicket(staffCtx(f.l1), { number: t.number, assigneeId: f.l1.userId });
  expect(await notices(f.l1.userId)).toEqual([]);
});

test('назначило правило: уведомление исполнителю', async () => {
  const t = f.tickets.aOrg;
  const other = await staffWithRole('agent_l1');
  await unassigned(t.ticketId);
  const { ruleId } = await saveRule(staffCtx(f.adminStaff), { name: 'Назначить', event: 'client_replied', conditions: { match: 'all', items: [] }, actions: [{ action: 'assign', userId: other.userId }], isStop: false });
  await setRuleEnabled(staffCtx(f.adminStaff), { ruleId, enabled: true });
  await pools.root.query(`insert into hdc_domain_events (org_id, ticket_id, kind, is_by_rule) values ($1, $2, 'client_replied', false)`, [f.orgA.orgId, t.ticketId]);
  await drainAutomation();
  expect((await notices(other.userId)).map((n) => n.ticket_id)).toEqual([t.ticketId]);
});

test('возврат со второй линии: уведомление тому, кто передавал', async () => {
  const t = f.tickets.aOrg;
  await unassigned(t.ticketId);
  await transferToL2(staffCtx(f.l1), { number: t.number, reason: 'suspected_bug', checked: 'Проверил журнал', needed: 'Нужен доступ к базе' });
  await returnToL1(staffCtx(f.care), { number: t.number, explanation: 'Доступ выдан' });
  expect((await notices(f.l1.userId)).map((n) => n.ticket_id)).toEqual([t.ticketId]);
});
