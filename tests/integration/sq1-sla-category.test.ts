import { expect, test } from 'vitest';
import { loadSlaConfig, saveSlaCategory } from '@/modules/hdr/api';
import { createTicket, exportMetrics, orgSlaSummary, refreshTicketSla } from '@/modules/hdt/api';
import { addWorkingMinutes, TASHKENT_DEFAULT } from '@/modules/hdt/sla';
import { clientCtx, staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Сроки по категории клиента A-D (план SQ1, шаг SQ1-4, решение 0424, миграция 0371).

const SYSTEM = { type: 'system', job: 'test' } as const;
const reset = () => pools.root.query(`delete from hdr_sla_category_policies; delete from hdr_sla_policies; delete from hdr_business_calendars;`);
const empty = { p1: null, p2: null, p3: null, p4: null };
const due = (ticketId: string) =>
  pools.root
    .query(`select first_response_due_on, resolution_due_on, created_on from hdt_tickets where ticket_id = $1`, [ticketId])
    .then((r) => r.rows[0] as { first_response_due_on: Date; resolution_due_on: Date; created_on: Date });

test('новое обращение организации категории A получает сроки категории, остальные приоритеты и организации общие', async () => {
  await reset();
  const f = await seedTwoOrgs();
  await pools.root.query(`update hdu_organizations set category = 'A' where org_id = $1`, [f.orgA.orgId]);
  await pools.root.query(`update hdu_organizations set category = null where org_id = $1`, [f.orgB.orgId]);
  await saveSlaCategory(staffCtx(f.adminStaff), { category: 'A', ...empty, p2: { firstResponseMinutes: 30, resolutionMinutes: 240 } });
  expect((await loadSlaConfig(f.l1.actor)).categories?.A?.p2).toEqual({ firstResponseMinutes: 30, resolutionMinutes: 240, resolutionDays: null });

  const input = { description: 'Не проводится накладная', type: 'bug', impact: 'major', locale: 'ru', attachmentIds: [] } as const;
  const a = await createTicket(await clientCtx(f.aUser), input);
  const b = await createTicket(await clientCtx(f.bUser), input);
  const idOf = async (number: number) => (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  const rowA = await due(await idOf(a.number));
  const rowB = await due(await idOf(b.number));
  // P2 категории A: 30 минут и 4 часа; организация без категории: общие 1 час и 8 часов.
  expect(rowA.first_response_due_on.toISOString()).toBe(addWorkingMinutes(rowA.created_on, 30, TASHKENT_DEFAULT).toISOString());
  expect(rowA.resolution_due_on.toISOString()).toBe(addWorkingMinutes(rowA.created_on, 240, TASHKENT_DEFAULT).toISOString());
  expect(rowB.first_response_due_on.toISOString()).toBe(addWorkingMinutes(rowB.created_on, 60, TASHKENT_DEFAULT).toISOString());
  expect(rowB.resolution_due_on.toISOString()).toBe(addWorkingMinutes(rowB.created_on, 480, TASHKENT_DEFAULT).toISOString());

  // Снятие срока категории: следующий пересчёт возвращает общий срок.
  await saveSlaCategory(staffCtx(f.adminStaff), { category: 'A', ...empty });
  const id = await idOf(a.number);
  await refreshTicketSla(SYSTEM, id, new Date());
  const again = await due(id);
  expect(again.first_response_due_on.toISOString()).toBe(addWorkingMinutes(again.created_on, 60, TASHKENT_DEFAULT).toISOString());
  expect((await pools.root.query(`select count(*)::int as n from hdr_sla_category_policies`)).rows[0].n).toBe(0);
  await reset();
});

test('сроки категории меняет только администратор: в коде и в базе; изменение пишется в журнал', async () => {
  await reset();
  const f = await seedTwoOrgs();
  await expect(saveSlaCategory(staffCtx(f.care), { category: 'B', ...empty, p1: { firstResponseMinutes: 10, resolutionMinutes: 120 } })).rejects.toMatchObject({ code: 'forbidden' });
  await saveSlaCategory(staffCtx(f.adminStaff), { category: 'B', ...empty, p1: { firstResponseMinutes: 10, resolutionMinutes: 120 }, p4: { firstResponseMinutes: 240, resolutionDays: 3 } });
  for (const actor of [f.l1.actor, f.care.actor, f.aAdmin.actor, SYSTEM]) {
    expect((await asActor(pools.app, actor, (c) => c.query(`update hdr_sla_category_policies set first_response_minutes = 1`))).rowCount).toBe(0);
    expect((await asActor(pools.app, actor, (c) => c.query(`delete from hdr_sla_category_policies`))).rowCount).toBe(0);
    await expect(
      asActor(pools.app, actor, (c) => c.query(`insert into hdr_sla_category_policies (category, priority, first_response_minutes, resolution_minutes) values ('C', 'p1', 1, 1)`)),
    ).rejects.toThrow(/row-level security/);
  }
  // Сроки категории - коммерческие условия: клиент видит только сроки категории своей организации, сотрудник и
  // система все (план HDR1, Б4, миграция 0515).
  await pools.root.query(`update hdu_organizations set category = 'B' where org_id = $1`, [f.orgA.orgId]);
  await pools.root.query(`update hdu_organizations set category = 'A' where org_id = $1`, [f.orgB.orgId]);
  const categoriesOf = async (actor: Parameters<typeof asActor>[1]) =>
    (await asActor(pools.app, actor, (c) => c.query(`select category from hdr_sla_category_policies order by priority`))).rows.map((r) => r.category as string);
  expect(await categoriesOf(f.aUser.actor)).toEqual(['B', 'B']);
  expect(await categoriesOf(f.bUser.actor)).toEqual([]);
  await pools.root.query(`update hdu_organizations set category = null where org_id = $1`, [f.orgB.orgId]);
  expect(await categoriesOf(f.bUser.actor)).toEqual([]);
  for (const actor of [f.l1.actor, f.care.actor, SYSTEM]) expect(await categoriesOf(actor)).toEqual(['B', 'B']);
  const audit = await pools.root.query(`select object_id, diff from hdc_audit_log where action = 'sla.category_policy_changed' and actor_id = $1 order by object_id`, [f.adminStaff.userId]);
  expect(audit.rows.map((r) => r.object_id)).toEqual(['B:p1', 'B:p4']);
  await reset();
});

test('неверные значения отклоняются схемой и проверками базы', async () => {
  await reset();
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await expect(saveSlaCategory(admin, { category: 'E', ...empty })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveSlaCategory(admin, { category: 'A', ...empty, p1: { firstResponseMinutes: 0, resolutionMinutes: 60 } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveSlaCategory(admin, { category: 'A', ...empty, p1: { firstResponseMinutes: 10, resolutionMinutes: 60, resolutionDays: 1 } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(pools.root.query(`insert into hdr_sla_category_policies (category, priority, first_response_minutes) values ('A', 'p1', 10)`)).rejects.toThrow(/check constraint/);
});

test('отчёт организации: сроки и оценки только её обращений, выгрузка с фильтром организации пишет его в журнал', async () => {
  await reset();
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  // У каждой организации по обращению из начальных данных; обращение A получает нарушение первого ответа и оценку 2.
  await pools.root.query(`update hdt_tickets set first_response_breached_on = now(), csat_score = 2 where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  const a = await orgSlaSummary(care, f.orgA.orgId);
  const b = await orgSlaSummary(care, f.orgB.orgId);
  expect(a?.firstResponse.breached).toBe(1);
  expect(a?.csatCount).toBe(1);
  expect(a?.csatAverage).toBe(2);
  expect(b?.firstResponse.breached).toBe(0);
  expect(b?.csatCount).toBe(0);
  // Линии без среза по организациям сводки не видят.
  expect(await orgSlaSummary(staffCtx(f.l1), f.orgA.orgId)).toBeNull();

  const out = await exportMetrics(care, { report: 'requests', period: '90', org: f.orgA.orgId });
  const orgColumn = out.columns.indexOf('org');
  expect(out.rows.length).toBeGreaterThan(0);
  expect(new Set(out.rows.map((row) => row[orgColumn]))).toEqual(new Set([f.orgA.name]));
  const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'metrics.exported' and actor_id = $1 order by created_on desc limit 1`, [f.care.userId]);
  expect(audit.rows[0].diff).toMatchObject({ report: 'requests', org: f.orgA.orgId });
  await expect(exportMetrics(care, { report: 'requests', period: '90', org: 'nope' })).rejects.toMatchObject({ code: 'invalid_input' });
});
