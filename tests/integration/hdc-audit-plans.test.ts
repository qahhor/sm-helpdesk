import { beforeEach, expect, test } from 'vitest';
import { listAudit } from '@/modules/hdc/api';
import { staffCtx } from './helpers/auth';
import { captureQueries, plansFor } from './helpers/bulk';
import { analyzeAll, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Индексы журнала аудита (план HDC1, шаг 4; разбор hdc М1, М2; решение 0517): история объекта за весь срок хранения и
// отбор по автору идут по индексу объекта или автора, а не перебором журнала по времени (i4) или просмотром таблицы.
// Журнал за 3 года вырастает до миллионов строк.
const FULL_SCAN = /Seq Scan on hdc_audit_log|hdc_audit_log_i4|hdc_audit_log_pk/;

let f: Fixture;
const THREE_YEARS_AGO = () => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - 3);
  return d.toISOString();
};

beforeEach(async () => {
  f = await seedTwoOrgs();
  // 200 тысяч записей за 3 года: 20 тысяч объектов и 500 авторов.
  await pools.root.query(
    `insert into hdc_audit_log (actor_type, actor_id, action, object_type, object_id, created_on)
     select 'staff', 'plan-actor-' || (g % 500), 'server.added', 'server', 'plan-object-' || (g % 20000), now() - (g % 1095) * interval '1 day' - g * interval '1 second'
     from generate_series(1, 200000) g`,
  );
  // Частый объект (обращение с долгой историей): 30 тысяч записей. Без индекса в порядке показа база сортирует их все.
  await pools.root.query(
    `insert into hdc_audit_log (actor_type, actor_id, action, object_type, object_id, created_on)
     select 'staff', 'plan-actor-1', 'server.added', 'server', 'plan-hot', now() - (g % 1095) * interval '1 day' - g * interval '1 second'
     from generate_series(1, 30000) g`,
  );
  await analyzeAll();
}, 120_000);

test('история объекта с долгой историей за 3 года идёт по индексу объекта i1 (М1)', async () => {
  const { result, queries } = await captureQueries(() => listAudit(staffCtx(f.adminStaff), { objectId: 'plan-hot', from: THREE_YEARS_AGO(), reads: 'show' }));
  expect(result.items.length).toBe(50);
  const plans = await plansFor(f.adminStaff.actor, queries, 'hdc_audit_log');
  expect(plans.length).toBeGreaterThan(0);
  // PostgreSQL 18: поиск по второй колонке i1 (object_type, object_id) с пропуском первой.
  expect(plans[0], plans[0]).toMatch(/hdc_audit_log_i1/);
  expect(plans[0], plans[0]).not.toMatch(FULL_SCAN);
});

test('отбор по автору за 3 года идёт по индексу автора i5 (М2)', async () => {
  const { result, queries } = await captureQueries(() => listAudit(staffCtx(f.adminStaff), { actorId: 'plan-actor-7', from: THREE_YEARS_AGO(), reads: 'show' }));
  expect(result.items.length).toBe(50);
  const plans = await plansFor(f.adminStaff.actor, queries, 'hdc_audit_log');
  expect(plans.length).toBeGreaterThan(0);
  expect(plans[0], plans[0]).toMatch(/hdc_audit_log_i5/);
  expect(plans[0], plans[0]).not.toMatch(FULL_SCAN);
});
