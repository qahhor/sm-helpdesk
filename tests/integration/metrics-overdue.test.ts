import { beforeEach, expect, test } from 'vitest';
import { exportMetrics, getMetrics, getSlaBreakdown, ticketsMinute } from '@/modules/hdt/api';
import { serviceReview } from '@/modules/hdt/api/service-review';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Просроченное обращение это нарушение сразу, а не с отметки минутной задачи (решение 0673, FR-SLA-06, FR-MET-04).
// Условия те же, что у самой отметки, поэтому числа до и после запуска задачи одинаковы.

const SYSTEM = { type: 'system', job: 'tickets.minute' } as const;
const PERIOD = { period: '7' };
let f: Fixture;
let now: Date;

const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const ahead = (hours: number) => ago(-hours);

/** Поля обращения в обход триггеров: сроки и статусы ставятся как есть. */
async function put(ticketId: string, fields: Record<string, unknown>): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    const names = Object.keys(fields);
    await client.query(`update hdt_tickets set ${names.map((name, i) => `${name} = $${i + 2}`).join(', ')} where ticket_id = $1`, [ticketId, ...Object.values(fields)]);
    await client.query('commit');
  } finally {
    client.release();
  }
}

beforeEach(async () => {
  f = await seedTwoOrgs();
  now = new Date();
  const calm = {
    status: 'in_progress', queue: 'l1', ai_state: 'none', created_on: ago(24), first_responded_on: null, first_response_due_on: ahead(5), first_response_breached_on: null,
    resolution_due_on: ahead(50), resolution_breached_on: null, sla_paused_on: null, resolved_on: null, closed_on: null, merged_into_id: null, resolution_type: null,
  };
  for (const ticket of Object.values(f.tickets)) await put(ticket.ticketId, calm);
  // Прошли оба срока, отметок ещё нет.
  await put(f.tickets.aOrg.ticketId, { first_response_due_on: ago(3), resolution_due_on: ago(1) });
  // Отвечает помощник: передача сотруднику начнёт срок заново, нарушения нет.
  await put(f.tickets.aMine.ticketId, { first_response_due_on: ago(3), ai_state: 'active' });
  // Ждём клиента: срок решения на паузе.
  await put(f.tickets.aPrivate.ticketId, { status: 'waiting_customer', first_responded_on: ago(20), resolution_due_on: ago(1), sla_paused_on: ago(10) });
  // Закрыто без ответа после срока: задача такие не отмечает.
  await put(f.tickets.bOrg.ticketId, { status: 'closed', first_response_due_on: ago(3), closed_on: ago(2), resolution_type: 'no_response' });
});

async function seen() {
  const admin = staffCtx(f.adminStaff);
  const { items } = await getSlaBreakdown(admin, { ...PERIOD, by: 'queue' }, now);
  const { overview } = await getMetrics(admin, PERIOD, now);
  const review = await serviceReview(admin, { ...PERIOD, metric: 'response', by: 'channel', locale: 'ru' }, now);
  const csv = await exportMetrics(admin, { ...PERIOD, report: 'requests' }, now);
  const at = (name: string) => (csv.columns as readonly string[]).indexOf(name);
  return {
    line: items.map((item) => ({ key: item.key, first: item.firstResponse, resolution: item.resolution })),
    first: overview.firstResponse,
    resolution: overview.resolution,
    listed: review.details.map((row) => row.number),
    exported: csv.rows.map((row) => [row[at('number')], row[at('firstResponseBreached')], row[at('resolutionBreached')]]).filter((row) => row[1] || row[2]),
  };
}

test('прошедший срок без отметки: нарушение в срезе, обзоре, списке и выгрузке; помощник, пауза и закрытое не нарушение', async () => {
  const view = await seen();
  expect(view.line).toEqual([{ key: 'l1', first: { total: 4, breached: 1, percent: 75 }, resolution: { total: 1, breached: 1, percent: 0 } }]);
  expect(view.first).toMatchObject({ total: 4, ok: 3 });
  expect(view.resolution).toMatchObject({ total: 1, ok: 0 });
  expect(view.listed).toEqual([f.tickets.aOrg.number]);
  expect(view.exported).toEqual([[expect.anything(), 1, 1]]);
});

test('отметка минутной задачи чисел не меняет: до и после запуска одно и то же', async () => {
  const before = await seen();
  await ticketsMinute(SYSTEM, now);
  const { rows } = await pools.root.query(`select first_response_breached_on = first_response_due_on as first, resolution_breached_on = resolution_due_on as resolution from hdt_tickets where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  expect(rows).toEqual([{ first: true, resolution: true }]);
  expect(await seen()).toEqual(before);
});
