import { beforeEach, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import { orgTicketPulse } from '@/modules/hdt/api';
import { ticketSourcesOfOrg, ticketsOfOrg } from '@/modules/hdt/api/history';
import { trendOpenTx, trendResolvedTx } from '@/modules/hdt/core/trend';
import { unidentifiedCountTx, unidentifiedRowsTx } from '@/modules/hdt/core/unidentified';
import { ensureServiceOrg, SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { staffCtx } from './helpers/auth';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { ticketsMinute } from '@/modules/hdt/api/jobs';
import { captureQueries, scansOf, seedBulkTickets } from './helpers/bulk';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Масштаб HDT2, часть В (docs/plans/HDT2.md): запросы показателей и фоновых задач на нагрузочном наборе.

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  await seedBulkTickets(50_000, 200, f.l1.userId, { finished: true });
  // Часть закрыта без решения и часть слита: они в "Открыто" не входят.
  await pools.root.query(`update hdt_tickets set resolved_on = null where status = 'closed' and number % 13 = 0`);
  await pools.root.query(`analyze hdt_tickets`);
}, 120_000);

const TZ = 'Asia/Tashkent';
const SYSTEM = { type: 'system', job: 'metrics.trend' } as const;

/** Прежний запрос (до HDT2): подзапрос на каждую корзину. Эталон итога. */
async function oldOpen(from: Date, to: Date, unit: 'day' | 'week', orgId?: string): Promise<{ bucket: string; open: number }[]> {
  return withActor(SYSTEM, async (tx) => (await tx.execute<{ bucket: string; open: number }>(sql`
    select to_char(g, 'YYYY-MM-DD') as bucket, (
      select count(*)::int from hdt_tickets t
      where t.created_on < least((g + ${`1 ${unit}`}::interval) at time zone ${TZ}, ${to.toISOString()}::timestamptz)
        and t.merged_into_id is null
        and not (t.status in ('resolved', 'closed') and t.resolved_on is null)
        and (t.resolved_on is null or t.resolved_on >= least((g + ${`1 ${unit}`}::interval) at time zone ${TZ}, ${to.toISOString()}::timestamptz))
        ${orgId ? sql`and t.org_id = ${orgId}::uuid` : sql``}
    ) as open
    from generate_series(
      date_trunc(${unit}, ${from.toISOString()}::timestamptz at time zone ${TZ}),
      (${to.toISOString()}::timestamptz at time zone ${TZ}) - interval '1 second',
      ${`1 ${unit}`}::interval
    ) g`)).rows);
}

test('М13: "Открыто на конец корзины" одним проходом даёт тот же итог, что подзапрос на каждую корзину', async () => {
  const now = Date.now();
  const cases: { from: Date; to: Date; unit: 'day' | 'week'; orgId?: string }[] = [
    { from: new Date(now - 30 * 86_400_000), to: new Date(now), unit: 'day' },
    { from: new Date(now - 366 * 86_400_000), to: new Date(now - 3 * 3_600_000), unit: 'week' },
    { from: new Date(now - 20 * 86_400_000), to: new Date(now - 5 * 86_400_000), unit: 'day', orgId: (await pools.root.query(`select org_id from hdt_tickets group by org_id order by count(*) desc limit 1`)).rows[0].org_id },
  ];
  for (const c of cases) {
    const fresh = await withActor(SYSTEM, (tx) => trendOpenTx(tx, { from: c.from, to: c.to, ...(c.orgId ? { orgId: c.orgId } : {}) }, c.unit, TZ));
    expect(fresh).toEqual(await oldOpen(c.from, c.to, c.unit, c.orgId));
  }
}, 120_000);

test('М13: ряд "Открыто" за год по неделям читает таблицу обращений один раз', async () => {
  const now = Date.now();
  const { queries } = await captureQueries(() => withActor(SYSTEM, (tx) => trendOpenTx(tx, { from: new Date(now - 366 * 86_400_000), to: new Date(now) }, 'week', TZ)));
  const scans = await scansOf(SYSTEM, queries.find((q) => q.text.includes('hdt_tickets'))!, 'hdt_tickets');
  expect(scans.reduce((n, s) => n + s.loops, 0), JSON.stringify(scans)).toBe(1);
}, 120_000);

test('М13: ряд "Решено" за несколько дней идёт по индексу даты решения, а не просмотром таблицы', async () => {
  const now = Date.now();
  // Набор покрывает около 35 суток; в портале за годами истории неделя ещё меньшая доля таблицы.
  const { queries } = await captureQueries(() => withActor(SYSTEM, (tx) => trendResolvedTx(tx, { from: new Date(now - 3 * 86_400_000), to: new Date(now) }, 'day', TZ)));
  const scans = await scansOf(SYSTEM, queries.find((q) => q.text.includes('hdt_tickets'))!, 'hdt_tickets');
  expect(scans.map((s) => s.node), JSON.stringify(scans)).not.toContain("Seq Scan");
}, 120_000);

test('М16: число и страница "Неопознанных" читают только открытые обращения служебной организации', async () => {
  await ensureServiceOrg();
  // Служебная организация с долгой историей: четверть набора, почти все закрыты.
  await pools.root.query(`set session_replication_role = replica;
    update hdt_tickets set org_id = '${SERVICE_ORG_ID}', visibility = 'private' where number % 4 = 0;
    set session_replication_role = origin;
    analyze hdt_tickets;`);
  const lead = staffCtx(f.l1).actor;
  const counted = await captureQueries(() => unidentifiedCountTx(lead));
  const listed = await captureQueries(() => unidentifiedRowsTx(lead, 1));
  for (const query of [...counted.queries, ...listed.queries].filter((q) => q.text.includes('hdt_tickets'))) {
    const scans = await scansOf(lead, query, 'hdt_tickets');
    // Открытых в служебной около 600 строк; прежнее условие "не закрыто" читало все 12 тысяч по индексу организации.
    expect(scans.reduce((n, s) => n + s.buffers, 0), `${query.text}\n${JSON.stringify(scans)}`).toBeLessThan(1500);
  }
}, 120_000);

test('М17: блок "Клиент" и история большой организации читают последние обращения, а не всю историю', async () => {
  // Большая организация с историей за четыре года: каждое пятое обращение набора, 10 тысяч строк.
  await pools.root.query(`set session_replication_role = replica;
    update hdt_tickets set org_id = '${f.orgA.orgId}', created_on = created_on - (number % 48) * interval '30 days',
                           resolved_on = resolved_on - (number % 48) * interval '30 days' where number % 5 = 0;
    set session_replication_role = origin;
    analyze hdt_tickets;`);
  const ctx = staffCtx(f.l1);
  const calls: (() => Promise<unknown>)[] = [() => orgTicketPulse(ctx, f.orgA.orgId), () => ticketsOfOrg(ctx, f.orgA.orgId), () => ticketSourcesOfOrg(ctx, f.orgA.orgId)];
  for (const call of calls) {
    const { queries } = await captureQueries(call);
    for (const query of queries.filter((q) => q.text.includes('hdt_tickets'))) {
      const scans = await scansOf(ctx.actor, query, 'hdt_tickets');
      expect(scans.reduce((n, s) => n + s.buffers, 0), `${query.text}\n${JSON.stringify(scans)}`).toBeLessThan(1500);
    }
  }
}, 120_000);

test('М18: напоминание "обновите клиента" раз в минуту читает только обращения "В разработке"', async () => {
  // Как в портале: у взятых в работу и закрытых обращений есть исполнитель (HDT2, М19).
  await pools.root.query(`update hdt_tickets set assignee_id = $1 where status <> 'new'`, [f.l1.userId]);
  await pools.root.query(`analyze hdt_tickets`);
  const SYSTEM_MINUTE = { type: 'system', job: 'tickets.minute' } as const;
  setJobQueueForTests(new MemoryJobQueue());
  try {
    const { queries } = await captureQueries(() => ticketsMinute(SYSTEM_MINUTE));
    const remind = queries.filter((q) => q.text.includes("t.status = 'in_development'"));
    expect(remind.length).toBeGreaterThan(0);
    for (const query of remind) {
      const scans = await scansOf(SYSTEM_MINUTE, query, 'hdt_tickets');
      // "В разработке" в наборе 500 строк из 50 тысяч.
      expect(scans.reduce((n, s) => n + s.buffers, 0), JSON.stringify(scans)).toBeLessThan(1500);
    }
  } finally {
    setJobQueueForTests(null);
  }
}, 120_000);
