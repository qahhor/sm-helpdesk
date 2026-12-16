import { beforeEach, expect, test } from 'vitest';
import { STAFF_TIMING_SETTINGS } from '@/modules/hdc/api';
import { refreshTicketSla } from '@/modules/hdt/api';
import { setPriority } from '@/modules/hdt/api/agent';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План AU1, И2 (аудит 16.12.2026, находки A1 и D13): сроки живого чата, перезвона и продаж из настройки действуют,
// когда срок пересчитывает действие сотрудника, а не только задача системы. Таблицу настроек под RLS прежде читали
// только система и администратор, и в транзакции сотрудника молча брались значения по умолчанию (3, 30 и 15 минут).

const SYSTEM = { type: 'system', job: 'tickets.minute' } as const;
let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  await pools.root.query(
    `insert into hdc_settings (code, value) values
       ('sla.live_first_response_minutes', '45'), ('sla.callback_minutes', '90'), ('sla.sales_first_response_minutes', '60')
     on conflict (code) do update set value = excluded.value`,
  );
});

const due = (ticketId: string) =>
  pools.root.query<{ due: string }>(`select first_response_due_on::text as due from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]!.due);

/** Срок после смены приоритета сотрудником равен сроку, который затем считает система по той же настройке. */
async function staffDueEqualsSystem(member: Parameters<typeof staffCtx>[0], ticket: { ticketId: string; number: number }): Promise<void> {
  await setPriority(staffCtx(member), { number: ticket.number, priority: 'p3', reason: 'Проверка срока' });
  const byStaff = await due(ticket.ticketId);
  await pools.root.query(`update hdt_tickets set first_response_due_on = null where ticket_id = $1`, [ticket.ticketId]);
  await refreshTicketSla(SYSTEM, ticket.ticketId);
  expect(byStaff).toBe(await due(ticket.ticketId));
}

test('И2: срок живого чата из настройки, когда приоритет меняет сотрудник первой линии', async () => {
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set mode = 'live', live_sla_on = now() - interval '1 minute' where ticket_id = $1`, [t.ticketId]);
  await staffDueEqualsSystem(f.l1, t);
});

test('И2: срок перезвона из настройки, когда приоритет меняет сотрудник первой линии', async () => {
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set callback_sla_on = now() - interval '1 minute' where ticket_id = $1`, [t.ticketId]);
  await staffDueEqualsSystem(f.l1, t);
});

test('И2: срок продаж из настройки, когда приоритет меняет сотрудник линии продаж', async () => {
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set queue = 'sales', assignee_id = null where ticket_id = $1`, [t.ticketId]);
  await staffDueEqualsSystem(await staffWithRole('sales'), t);
});

test('И2: сотрудник читает в настройках только сроки из закрытого списка', async () => {
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true') on conflict (code) do nothing`);
  const client = await pools.app.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.actor_type', 'staff', true), set_config('app.user_id', $1, true), set_config('app.staff_role', 'agent_l1', true)`, [f.l1.userId]);
    const { rows } = await client.query<{ code: string }>(`select code from hdc_settings order by code`);
    expect(rows.map((r) => r.code)).toEqual(['sla.callback_minutes', 'sla.live_first_response_minutes', 'sla.sales_first_response_minutes']);
    await client.query('rollback');
  } finally {
    client.release();
  }
});

test('И2: список сроков в коде совпадает с политикой сотрудника', async () => {
  const { rows } = await pools.root.query<{ qual: string }>(`select qual from pg_policies where tablename = 'hdc_settings' and policyname = 'hdc_settings_staff_timing_select'`);
  const codes = [...rows[0]!.qual.matchAll(/'([a-z_.]+)'::text/g)].map((m) => m[1]).filter((c) => c !== 'staff');
  expect(codes.sort()).toEqual([...STAFF_TIMING_SETTINGS].sort());
});
