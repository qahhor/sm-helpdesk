import { beforeEach, expect, test } from 'vitest';
import { RATE_RULES } from '../helpers/rate-rules';
import { buildCsv, exportQueue, getQueueView, listQueue, saveQueueView } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdu/api';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// MR12 часть А (решение 0509): выгрузка очереди в CSV и выбор столбцов (правило интерфейса 5 ТЗ). Выгрузка идёт по
// тем же условиям, что экран, без темы обращения (решение 16), только ролям выгрузки показателей, с пределом частоты
// и записью в журнал аудита. Скрытые столбцы сотрудник выбирает себе сам, другим они не меняются.

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
});

const lead = (member: { userId: string; name: string; actor: StaffContext['actor'] }): StaffContext => ({ ...staffCtx(member), isLead: true });
const sorted = (values: unknown[]) => values.map(Number).sort((a, b) => a - b);
const audit = (action: string) => pools.root.query(`select actor_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);

test('строки те же, что в очереди по тем же условиям; темы обращения в файле нет', async () => {
  await pools.root.query(`update hdt_tickets set priority = 'p1' where ticket_id = any($1)`, [[f.tickets.aOrg.ticketId, f.tickets.bOrg.ticketId]]);
  const care = staffCtx(f.care);
  const input = { queue: 'all', priority: 'p1' };
  const out = await exportQueue(care, input);
  const screen = await listQueue(care, input);
  const number = out.columns.indexOf('number');
  expect(sorted(out.rows.map((row) => row[number]))).toEqual(sorted(screen.items.map((item) => item.number)));
  expect(out.columns).not.toContain('title');
  const csv = buildCsv(out.columns, out.rows);
  for (const ticket of [f.tickets.aOrg, f.tickets.bOrg]) expect(csv).not.toContain(ticket.title);
  // Статус и приоритет кодами, как в выгрузке показателей.
  expect(out.rows[0]?.[out.columns.indexOf('priority')]).toBe('p1');
  expect(out.truncated).toBe(false);
});

test('выгружают care, product, admin и руководитель линии; первая линия без отметки руководителя нет', async () => {
  const product = await staffWithRole('product');
  const allowed: Record<string, StaffContext> = { care: staffCtx(f.care), admin: staffCtx(f.adminStaff), product: staffCtx(product), lead: lead(f.l1) };
  for (const [name, ctx] of Object.entries(allowed)) expect((await exportQueue(ctx, { queue: 'all' })).rows.length, name).toBeGreaterThan(0);
  await expect(exportQueue(staffCtx(f.l1), { queue: 'all' })).rejects.toMatchObject({ code: 'forbidden' });
  // Неверные условия отклоняет та же схема, что у экрана.
  await expect(exportQueue(staffCtx(f.care), { queue: 'all', priority: 'urgent' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('каждая выгрузка в журнале аудита; больше предела в час нельзя', async () => {
  const care = staffCtx(f.care);
  const out = await exportQueue(care, { queue: 'all' });
  const rows = await audit('queue.exported');
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ actor_id: f.care.userId, diff: { queue: 'all', rows: out.rows.length, truncated: false } });
  for (let i = 1; i < RATE_RULES.queueExportPerUser.limit; i += 1) await exportQueue(care, { queue: 'all' });
  await expect(exportQueue(care, { queue: 'all' })).rejects.toMatchObject({ code: 'rate_limited' });
});

test('формула в названии организации не исполняется в Excel', async () => {
  await pools.root.query(`update hdu_organizations set name = '=HYPERLINK("x")' where org_id = $1`, [f.orgA.orgId]);
  const out = await exportQueue(staffCtx(f.care), { queue: 'all' });
  expect(buildCsv(out.columns, out.rows)).toContain(`"'=HYPERLINK(""x"")"`);
});

test('скрытые столбцы: свои у каждого сотрудника, выгрузка их не содержит, неизвестный столбец отклоняется', async () => {
  const care = staffCtx(f.care);
  const admin = staffCtx(f.adminStaff);
  expect(await getQueueView(care)).toEqual({ hidden: [] });
  // Порядок как в перечне столбцов, повторы убираются.
  await saveQueueView(care, { hidden: ['assignee', 'sla', 'sla'] });
  expect(await getQueueView(care)).toEqual({ hidden: ['sla', 'assignee'] });
  expect(await getQueueView(admin)).toEqual({ hidden: [] });
  const mine = await exportQueue(care, { queue: 'all' });
  expect(mine.columns).not.toContain('assignee');
  expect(mine.columns).not.toContain('sla');
  expect(mine.columns).toContain('number');
  expect((await exportQueue(admin, { queue: 'all' })).columns).toContain('assignee');
  // Номер и тема видны всегда: их скрыть нельзя.
  for (const bad of [['number'], ['title'], ['nope']]) await expect(saveQueueView(care, { hidden: bad })).rejects.toMatchObject({ code: 'invalid_input' });
  await saveQueueView(care, { hidden: [] });
  expect(await getQueueView(care)).toEqual({ hidden: [] });
});
