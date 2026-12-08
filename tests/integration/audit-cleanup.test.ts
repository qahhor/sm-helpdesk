import { expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { AUDIT_RETENTION_YEARS, cleanupAudit } from '@/modules/hdc/api';
import { asActor, pools } from './helpers/db';

// Веха CA, поток А (ТЗ 14.6; решение 0296, ответ 8; решение 0311): журнал аудита хранится 3 года, ночная очистка
// (шаг audit задачи maintenance.cleanup) удаляет более старые записи. Граница по секунде с обеих сторон. Более свежую
// запись не удаляет и ошибочный вызов: её не пускает политика базы (миграции 0053 и 0054).

const SYSTEM: SystemActor = { type: 'system', job: 'maintenance.cleanup' };
const YEAR_MS = 365 * 86_400_000;

/** Запись журнала с заданным временем: под суперпользователем без триггеров (время записи ставит база). */
async function auditAt(createdOn: Date, objectId: string): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`insert into hdc_audit_log (actor_type, action, object_type, object_id, created_on) values ('system', 'org.provisioned', 'organization', $1, $2)`, [objectId, createdOn]);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const remaining = () => pools.root.query(`select object_id from hdc_audit_log where action = 'org.provisioned' order by object_id`).then((r) => r.rows.map((x) => x.object_id as string));

test('14.6: audit records older than 3 years by a second are removed, younger by a second stay', async () => {
  expect(AUDIT_RETENTION_YEARS).toBe(3);
  const now = new Date();
  const border = new Date(now);
  border.setUTCFullYear(border.getUTCFullYear() - 3);
  await auditAt(new Date(border.getTime() - 1000), 'older-by-second');
  await auditAt(new Date(border.getTime() - 2 * YEAR_MS), 'five-years');
  await auditAt(new Date(border.getTime() + 1000), 'younger-by-second');
  await auditAt(new Date(now.getTime() - 86_400_000), 'yesterday');

  expect(await cleanupAudit(SYSTEM, now)).toBe(2);
  expect(await remaining()).toEqual(['yesterday', 'younger-by-second']);
  // Повтор ничего не удаляет.
  expect(await cleanupAudit(SYSTEM, now)).toBe(0);
});

test('14.6: a wrong clock or a direct delete cannot remove a record younger than 3 years (database policy)', async () => {
  const now = new Date();
  await auditAt(new Date(now.getTime() - 2 * YEAR_MS), 'two-years');
  await auditAt(new Date(now.getTime() - 60_000), 'minute');
  // Ошибочный вызов с часами на 10 лет вперёд: запрос выбрал бы обе записи, политика базы их не пускает.
  const future = new Date(now.getTime() + 10 * YEAR_MS);
  expect(await cleanupAudit(SYSTEM, future)).toBe(0);
  expect(await remaining()).toEqual(['minute', 'two-years']);
  // Прямое удаление под системой тоже не проходит.
  expect((await asActor(pools.app, SYSTEM, (c) => c.query(`delete from hdc_audit_log where object_id in ('two-years', 'minute')`))).rowCount).toBe(0);
  expect(await remaining()).toEqual(['minute', 'two-years']);
});
