import { beforeEach, expect, test } from 'vitest';
import { bindTicket, setPriority } from '@/modules/hdt/api';
import { ensureServiceOrg, SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { saveRule, setRuleEnabled } from '@/modules/hdw/api/rules';
import { staffCtx } from './helpers/auth';
import { drainAutomation, seedBuiltinRules } from './helpers/automation';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// HDT2, Б14, часть 2 (вопрос 1): P1 в "Неопознанных" дежурных не будит, сообщение уходит после привязки к организации.

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  await seedBuiltinRules();
  await ensureServiceOrg();
});
const oncall = (ticketId: string) => pools.root.query(`select channel, payload from hdn_outbox where ticket_id = $1 and template = 'oncall_p1' order by channel`, [ticketId]).then((r) => r.rows);
const notifiedOn = (ticketId: string) => pools.root.query(`select oncall_notified_on from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0].oncall_notified_on);

async function guestTicket() {
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set org_id = $2, visibility = 'private', status = 'new', assignee_id = null, first_responded_on = null where ticket_id = $1`, [t.ticketId, SERVICE_ORG_ID]);
  return t;
}

test('P1 в "Неопознанных": сообщения дежурным нет, после привязки уходит одно с названием организации', async () => {
  const t = await guestTicket();
  await setPriority(staffCtx(f.care), { number: t.number, priority: 'p1', reason: 'Стоит склад' });
  await drainAutomation();
  expect(await oncall(t.ticketId)).toEqual([]);
  expect(await notifiedOn(t.ticketId)).toBeNull();
  // Правило администратора на смену приоритета от привязки не срабатывает: приоритет не менялся.
  const admin = staffCtx(f.adminStaff);
  const { ruleId } = await saveRule(admin, { name: 'На приоритет', event: 'priority_changed', conditions: { match: 'all', items: [] }, actions: [{ action: 'add_note', text: 'Заметка' }], isStop: false });
  await setRuleEnabled(admin, { ruleId, enabled: true });
  await bindTicket(staffCtx(f.care), { number: t.number, orgId: f.orgA.orgId });
  await drainAutomation();
  const sent = await oncall(t.ticketId);
  expect(sent.map((row) => row.channel)).toEqual(['email', 'telegram']);
  expect(sent[0].payload).toMatchObject({ number: t.number, orgName: f.orgA.name });
  expect(await notifiedOn(t.ticketId)).not.toBeNull();
  expect((await pools.root.query(`select 1 from hdw_rule_runs where rule_id = $1`, [ruleId])).rowCount).toBe(0);
});

test('привязка обращения не P1 и P1 с данным ответом дежурных не будит', async () => {
  const t = await guestTicket();
  await pools.root.query(`update hdt_tickets set priority = 'p3' where ticket_id = $1`, [t.ticketId]);
  await bindTicket(staffCtx(f.care), { number: t.number, orgId: f.orgA.orgId });
  await drainAutomation();
  expect(await oncall(t.ticketId)).toEqual([]);
  const other = f.tickets.aMine;
  await pools.root.query(`update hdt_tickets set org_id = $2, visibility = 'private', status = 'in_progress', priority = 'p1', first_responded_on = now() where ticket_id = $1`, [other.ticketId, SERVICE_ORG_ID]);
  await bindTicket(staffCtx(f.care), { number: other.number, orgId: f.orgA.orgId });
  await drainAutomation();
  expect(await oncall(other.ticketId)).toEqual([]);
});
