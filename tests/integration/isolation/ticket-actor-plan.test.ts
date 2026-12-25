import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { staffWithRole } from '../helpers/auth';
import { appUrl, asActor, pools, system } from '../helpers/db';
import { seedTwoOrgs, type TicketRef } from './fixture';

test('при подсчёте обращений три проверки актора RLS выполняются не чаще раза на запрос', async () => {
  const f = await seedTwoOrgs();
  const result = await asActor(pools.app, f.l1.actor, (c) =>
    c.query(`explain (analyze, verbose, format json)
      select count(*) from hdt_tickets where status not in ('resolved', 'closed')`),
  );
  type Step = { 'Parent Relationship': string; Output?: string[]; 'Actual Loops': number };
  const steps: Step[] = result.rows[0]['QUERY PLAN'][0].Plan.Plans;
  const initial = steps.filter((s) => s['Parent Relationship'] === 'InitPlan' && s.Output?.some((o) => o.includes('app.actor_type')));
  const isScope = (s: Step) => s.Output?.some((o) => o.includes('app.system_org_id')) ?? false;
  const checks = initial.filter((s) => !isScope(s));
  expect(checks).toHaveLength(3);
  // Область системы (миграция 0622) добавляет к ним два обращения к app.system_scope(), тоже один раз на запрос.
  const scope = initial.filter(isScope);
  expect(scope).toHaveLength(2);
  expect(Math.max(...scope.map((s) => s['Actual Loops']))).toBeLessThanOrEqual(1);
  // Короткое замыкание OR может оставить часть проверок без вызова.
  expect(Math.max(...checks.map((s) => s['Actual Loops']))).toBe(1);
});

test('общий план на одном соединении каждый раз учитывает права нового актора на чтение и запись обращений', async () => {
  const f = await seedTwoOrgs();
  const product = (await staffWithRole('product')).actor;
  const { aOrg, aPrivate, aMine, bOrg, bPrivate } = f.tickets;
  const all = Object.values(f.tickets);
  const cases: [Actor, TicketRef[], number][] = [
    [f.l1.actor, all, 1],
    [product, all, 0],
    [f.bUser.actor, [bOrg], 0],
    [f.aAdmin.actor, [aOrg, aPrivate, aMine], 0],
    [f.aUser.actor, [aOrg, aMine], 0],
    [{ type: 'public' }, [], 0],
    [{ type: 'agent', userId: randomUUID(), tokenId: randomUUID(), ticketId: null, tools: [] }, [], 0],
    [system, all, 1],
  ];
  const pool = new Pool({ connectionString: appUrl, max: 1 });
  const read = { name: 'srch1_read', text: 'select ticket_id from hdt_tickets order by ticket_id' };
  const write = { name: 'srch1_write', text: "update hdt_tickets set priority = 'p1' where ticket_id = $1", values: [bPrivate.ticketId] };
  try {
    for (const [actor, visible, changed] of cases) {
      await asActor(pool, actor, async (c) => {
        await c.query('set local plan_cache_mode = force_generic_plan');
        const tickets = await c.query(read);
        expect(tickets.rows.map((r) => r.ticket_id)).toEqual(visible.map((t) => t.ticketId).sort());
        expect((await c.query(write)).rowCount).toBe(changed);
      });
    }
    // После COMMIT соединение без актора не наследует доступ системы.
    expect((await pool.query(read)).rows).toEqual([]);
    const plans = await pool.query(`select generic_plans::int as uses from pg_prepared_statements
      where name in ('srch1_read', 'srch1_write') order by name`);
    expect(plans.rows).toEqual([{ uses: cases.length + 1 }, { uses: cases.length }]);
  } finally {
    await pool.end();
  }
});
