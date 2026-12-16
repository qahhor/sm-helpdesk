import { expect, test } from 'vitest';
import { exportMetrics, slaByCategory } from '@/modules/hdt/api/metrics';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Соблюдение SLA по категориям клиентов (план ST1, Б5; решение 0570): первый ответ и решение вместе, доля сроков,
// выполненных вовремя, среди сроков с итогом. Стратегия Smartup требует больше 95%.

async function ticket(orgId: string, authorId: string, sla: { firstOk?: boolean; firstBreached?: boolean; resolvedOk?: boolean; resolvedBreached?: boolean }) {
  const resolved = sla.resolvedOk || sla.resolvedBreached;
  await pools.root.query(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, resolved_on,
       first_responded_on, first_response_breached_on, resolution_breached_on)
     values ($1, $2, 'bug', 'major', 'p3', 'org', 'Срок', 'Описание', 'ru', 'portal', $3, $4, $5, $6, $7)`,
    [
      orgId,
      authorId,
      resolved ? 'resolved' : 'in_progress',
      resolved ? new Date() : null,
      sla.firstOk || sla.firstBreached ? new Date() : null,
      sla.firstBreached ? new Date() : null,
      sla.resolvedBreached ? new Date() : null,
    ],
  );
}

test('доля сроков в срок по категориям A-D совпадает с ручным счётом; выгрузка теми же числами', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`update hdu_organizations set category = 'A' where org_id = $1`, [f.orgA.orgId]);
  await pools.root.query(`update hdu_organizations set category = 'C' where org_id = $1`, [f.orgB.orgId]);
  // A: первый ответ в срок 2 из 3, решение в срок 1 из 2: вместе 3 из 5, 60%.
  await ticket(f.orgA.orgId, f.aUser.userId, { firstOk: true, resolvedOk: true });
  await ticket(f.orgA.orgId, f.aUser.userId, { firstOk: true, resolvedBreached: true });
  await ticket(f.orgA.orgId, f.aUser.userId, { firstBreached: true });
  // C: 2 из 2, 100%.
  await ticket(f.orgB.orgId, f.bUser.userId, { firstOk: true, resolvedOk: true });
  const care = staffCtx(f.care);
  const result = await slaByCategory(care, { period: '7' });
  const byCategory = Object.fromEntries(result.items.map((row) => [row.category ?? 'none', row]));
  expect(byCategory.A).toMatchObject({ decided: 5, ok: 3, percent: 60, firstResponse: { ok: 2, total: 3 }, resolution: { ok: 1, total: 2 } });
  expect(byCategory.C).toMatchObject({ decided: 2, ok: 2, percent: 100 });
  expect(byCategory.B).toMatchObject({ decided: 0, ok: 0, percent: null });
  expect(result.items.map((row) => row.category)).toEqual(['A', 'B', 'C', 'D']);
  // Общая строка включает и организации без категории; на этом наборе все с категорией.
  expect(result.total).toMatchObject({ decided: 7, ok: 5 });
  const csv = await exportMetrics(care, { report: 'sla_categories', period: '7' });
  expect(csv.columns).toEqual(['category', 'created', 'firstResponsePercent', 'resolutionPercent', 'slaPercent', 'slaDecided']);
  // В организации A ещё 3 обращения окружения теста без итога сроков: создано 6.
  expect(csv.rows.find((row) => row[0] === 'A')).toEqual(['A', 6, '66,7', '50', '60', 5]);
  // Первой линии срез по организациям закрыт.
  await expect(slaByCategory(staffCtx(f.l1), { period: '7' })).rejects.toMatchObject({ code: 'forbidden' });
});
