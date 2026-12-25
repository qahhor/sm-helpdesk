import { expect, test } from 'vitest';
import { getMetrics, getSlaBreakdown } from '@/modules/hdt/api';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Срез нарушений сроков по линиям и исполнителям (аудит удобства 06.12.2026, С11; план UX4, решение 0317). Счёт тот же,
// что у обзора: доля без нарушения среди обращений с известным исходом по сроку. Обращение, закрытое по
// просьбе клиента (итог withdrawn), в долю "решено в срок" не входит.

const NOW = new Date('2026-11-20T10:00:00Z');
const WEEK = { period: 'custom', from: '2026-11-02', to: '2026-11-08' };
const created = '2026-11-03T05:00:00Z';

type Seed = { title: string; queue: string; assignee: string | null; frBreached?: boolean; resBreached?: boolean; resolved?: boolean; withdrawn?: boolean };

async function seed(orgId: string, authorId: string, rows: Seed[]): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    for (const r of rows)
      await client.query(
        `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, queue, assignee_id,
                                  created_on, modified_on, first_responded_on, first_response_due_on, first_response_breached_on,
                                  resolution_due_on, resolution_breached_on, resolved_on, closed_on, resolution_type)
         values ($1, $2, 'question', 'minor', 'p3', 'org', $3, 'Текст', 'ru', 'portal', $4, $5, $6, $7, $7,
                 '2026-11-03T06:00:00Z', '2026-11-03T05:30:00Z', $8, '2026-11-05T05:00:00Z', $9, $10, $11, $12)`,
        [
          orgId,
          authorId,
          r.title,
          r.resolved || r.withdrawn ? 'closed' : 'in_progress',
          r.queue,
          r.assignee,
          created,
          r.frBreached ? '2026-11-03T05:30:00Z' : null,
          r.resBreached ? '2026-11-05T05:00:00Z' : null,
          r.resolved || r.withdrawn ? '2026-11-04T05:00:00Z' : null,
          r.resolved || r.withdrawn ? '2026-11-04T05:00:00Z' : null,
          r.withdrawn ? 'withdrawn' : r.resolved ? 'solved' : null,
        ],
      );
  } finally {
    await client.query(`set session_replication_role = origin`).catch(() => undefined);
    client.release();
  }
}

test('срез по линиям и исполнителям: доля в срок и число нарушений, сумма совпадает с обзором', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`delete from hdt_tickets where created_on >= '2026-11-02' and created_on < '2026-11-09'`);
  const azizId = f.l1.userId;
  const kamilaId = f.care.userId;
  await seed(f.orgA.orgId, f.aUser.userId, [
    // Первая линия, Азиз: 3 обращения, у одного нарушен первый ответ, все решены, у одного нарушено решение.
    { title: 'B-1', queue: 'l1', assignee: azizId, resolved: true },
    { title: 'B-2', queue: 'l1', assignee: azizId, frBreached: true, resolved: true },
    { title: 'B-3', queue: 'l1', assignee: azizId, resolved: true, resBreached: true },
    // Вторая линия, Камила: 2 обращения, оба с нарушенным первым ответом, одно решено.
    { title: 'B-4', queue: 'l2', assignee: kamilaId, frBreached: true, resolved: true },
    { title: 'B-5', queue: 'l2', assignee: kamilaId, frBreached: true },
    // Без исполнителя на первой линии; закрыто по просьбе клиента: в долю решения не входит.
    { title: 'B-6', queue: 'l1', assignee: null, withdrawn: true },
  ]);
  const admin = staffCtx(f.adminStaff);
  const byLine = await getSlaBreakdown(admin, { ...WEEK, by: 'queue' }, NOW);
  const l1 = byLine.items.find((i) => i.key === 'l1');
  const l2 = byLine.items.find((i) => i.key === 'l2');
  expect(l1).toMatchObject({ created: 4, firstResponse: { total: 4, breached: 1 }, resolution: { total: 3, breached: 1 } });
  expect(l2).toMatchObject({ created: 2, firstResponse: { total: 2, breached: 2 } });
  // У B-5 срок решения 05.11 прошёл, а отметки ещё нет: это уже нарушение, как и в обзоре (решение 0673).
  expect(l2?.resolution).toMatchObject({ total: 2, breached: 1 });

  const byAssignee = await getSlaBreakdown(admin, { ...WEEK, by: 'assignee' }, NOW);
  expect(byAssignee.items.find((i) => i.key === azizId)).toMatchObject({ name: f.l1.name, created: 3, firstResponse: { breached: 1 }, resolution: { breached: 1 } });
  expect(byAssignee.items.find((i) => i.key === kamilaId)).toMatchObject({ name: f.care.name, created: 2, firstResponse: { breached: 2 }, resolution: { breached: 1 } });
  expect(byAssignee.items.find((i) => i.key === null)).toMatchObject({ created: 1, resolution: { total: 0 } });
  // Больше нарушений выше: у Камилы 3, у Азиза 2, хотя обращений у него больше.
  expect(byAssignee.items.slice(0, 2).map((i) => i.key)).toEqual([kamilaId, azizId]);

  // Суммы по линиям совпадают с обзором.
  const overview = (await getMetrics(admin, WEEK, NOW)).overview;
  const sum = (pick: (i: (typeof byLine.items)[number]) => number) => byLine.items.reduce((acc, i) => acc + pick(i), 0);
  expect(sum((i) => i.firstResponse.total)).toBe(overview.firstResponse.total);
  expect(sum((i) => i.firstResponse.total - i.firstResponse.breached)).toBe(overview.firstResponse.ok);
  expect(sum((i) => i.resolution.total)).toBe(overview.resolution.total);
  expect(sum((i) => i.resolution.total - i.resolution.breached)).toBe(overview.resolution.ok);
});

test('срез видят Customer Care, продукт и администратор; первая линия без руководства нет', async () => {
  const f = await seedTwoOrgs();
  for (const ctx of [staffCtx(f.care), staffCtx(await staffWithRole('product')), staffCtx(f.adminStaff)])
    await expect(getSlaBreakdown(ctx, { ...WEEK, by: 'queue' }, NOW)).resolves.toMatchObject({ items: expect.any(Array) });
  await expect(getSlaBreakdown(staffCtx(f.l1), { ...WEEK, by: 'assignee' }, NOW)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(getSlaBreakdown(staffCtx(f.adminStaff), { ...WEEK, by: 'org' }, NOW)).rejects.toMatchObject({ code: 'invalid_input' });
});
