import { expect, test } from 'vitest';
import { getMetricsTrend, type MetricsTrend } from '@/modules/hdt/api';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// "Показатели / Динамика" (план INT1, шаг INT1-4, решение 0435). Корзины по дням в поясе календаря (Ташкент, UTC+5):
// создано и сроки по дате создания, решено по дате решения, открыто на конец дня по датам. База общая для всех тестов,
// поэтому проверяется прирост: тот же расчёт до и после посева.

const NOW = new Date('2026-12-12T10:00:00Z');
const WEEK = { period: 'custom', from: '2024-03-04', to: '2024-03-10' };

type Row = { created: string; resolved?: string; status: string; csat?: number };

async function seed(orgId: string, authorId: string, rows: Row[]): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    for (const [index, r] of rows.entries())
      await client.query(
        `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, queue,
                                  created_on, modified_on, first_responded_on, first_response_due_on, resolution_due_on, resolved_on, closed_on, resolution_type, csat_score)
         values ($1, $2, 'question', 'minor', 'p3', 'org', $3, 'Текст', 'ru', 'portal', $4::text, 'l1', $5, $5, $5::timestamptz + interval '10 minutes',
                 $5::timestamptz + interval '1 hour', $5::timestamptz + interval '3 days', $6::timestamptz, case when $4 = 'closed' then $6::timestamptz end, case when $6::timestamptz is null then null else 'solved' end, $7)`,
        [orgId, authorId, `TREND-${index}`, r.status, r.created, r.resolved ?? null, r.csat ?? null],
      );
  } finally {
    await client.query(`set session_replication_role = origin`).catch(() => undefined);
    client.release();
  }
}

const diff = (after: MetricsTrend, before: MetricsTrend, key: 'created' | 'resolved' | 'open' | 'rated') => after.points.map((p, i) => p[key] - (before.points[i]?.[key] ?? 0));

test('по дням: создано, решено, открыто на конец дня, оценки и часы создания', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  const before = await getMetricsTrend(care, WEEK, NOW);
  expect(before.unit).toBe('day');
  expect(before.points.map((p) => p.bucket)).toEqual(['2024-03-04', '2024-03-05', '2024-03-06', '2024-03-07', '2024-03-08', '2024-03-09', '2024-03-10']);

  await seed(f.orgA.orgId, f.aUser.userId, [
    // Понедельник 10:00 по Ташкенту, решено в среду 10:00, оценка 5.
    { created: '2024-03-04T05:00:00Z', resolved: '2024-03-06T05:00:00Z', status: 'closed', csat: 5 },
    // Понедельник 10:00, открыто.
    { created: '2024-03-04T05:00:00Z', status: 'new' },
    // Вторник 19:00, решено в тот же вечер.
    { created: '2024-03-05T14:00:00Z', resolved: '2024-03-05T15:00:00Z', status: 'resolved' },
    // Создано до периода, решено в четверг: в "создано" не входит, в "решено" и "открыто" входит.
    { created: '2024-02-20T05:00:00Z', resolved: '2024-03-07T05:00:00Z', status: 'closed' },
  ]);
  const after = await getMetricsTrend(care, WEEK, NOW);
  expect(diff(after, before, 'created')).toEqual([2, 1, 0, 0, 0, 0, 0]);
  expect(diff(after, before, 'resolved')).toEqual([0, 1, 1, 1, 0, 0, 0]);
  expect(diff(after, before, 'open')).toEqual([3, 3, 2, 1, 1, 1, 1]);
  expect(diff(after, before, 'rated')).toEqual([1, 0, 0, 0, 0, 0, 0]);
  expect(after.heatmap[0]![10]! - before.heatmap[0]![10]!).toBe(2);
  expect(after.heatmap[1]![19]! - before.heatmap[1]![19]!).toBe(1);
  expect(after.heatmapMax).toBeGreaterThanOrEqual(2);
});

test('длинный период по неделям с понедельника; первая линия видит, клиентский вход нет; неверный период', async () => {
  const f = await seedTwoOrgs();
  const trend = await getMetricsTrend(staffCtx(f.l1), { period: 'custom', from: '2024-01-03', to: '2024-03-31' }, NOW);
  expect(trend.unit).toBe('week');
  expect(trend.points[0]?.bucket).toBe('2024-01-01');
  expect(trend.points.at(-1)?.bucket).toBe('2024-03-25');
  expect(trend.points).toHaveLength(13);
  await expect(getMetricsTrend({ actor: { type: 'client' } } as never, WEEK, NOW)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(getMetricsTrend(staffCtx(f.l1), { period: 'custom', from: '2024-03-10', to: '2024-03-01' }, NOW)).rejects.toMatchObject({ code: 'invalid_input' });
});
