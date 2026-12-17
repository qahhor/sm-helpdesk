import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { setLogSinkForTests } from '@/lib/log';
import { MemoryStorage, setStorageForTests } from '@/modules/hdc/testing';
import { runClientDataRetention } from '@/modules/hdt/api/retention';
import { migrate } from '../../scripts/db/migrate.mjs';
import { dropMigratedObjects, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Веха CA, поток А (ТЗ 14.6; решение 0296, ответ 7; решение 0311): миграция 0292 включает удаление вложений через год
// после закрытия обращения. Настройка retention.client_data_enabled становится true в той же транзакции, что строка
// журнала аудита settings.changed от системы. Временная политика владельца базы создаётся и снимается там же: набор
// политик настроек и журнала до и после одинаковый. Удаление обращений миграция не включает (ответ 7).

const SYSTEM = { type: 'system', job: 'retention.client_data' } as const;

const upTo = async (prefix: string): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
  await migrate({ dir });
};
const policies = (table: string) =>
  pools.root
    .query(`select polname, polcmd, polroles::regrole[]::text, pg_get_expr(polqual, polrelid) as q, pg_get_expr(polwithcheck, polrelid) as c from pg_policy where polrelid = $1::regclass order by polname`, [table])
    .then((r) => r.rows);

afterEach(() => {
  setStorageForTests(null);
  setLogSinkForTests(null);
});

// Свой предел: под нагрузкой полного прогона 24 с при пределе набора 30 с (план AU2, И3-4).
test('migration 0292 turns attachment deletion on with a system audit row; the nightly job then expires a file closed over a year ago and keeps a younger one', async () => {
  await dropMigratedObjects();
  await upTo('0292');
  const before = { settings: await policies('hdc_settings'), audit: await policies('hdc_audit_log') };
  expect((await pools.root.query(`select value from hdc_settings where code = 'retention.client_data_enabled'`)).rows).toEqual([]);

  await migrate();

  expect((await pools.root.query(`select value from hdc_settings where code = 'retention.client_data_enabled'`)).rows).toEqual([{ value: true }]);
  expect((await pools.root.query(`select actor_type, actor_id, object_type, object_id, diff from hdc_audit_log where action = 'settings.changed'`)).rows).toEqual([
    { actor_type: 'system', actor_id: null, object_type: 'setting', object_id: 'retention.client_data_enabled', diff: { on: true, from: null, migration: '0292', reason: 'решение 0296, ответ 7' } },
  ]);
  // Миграция 0292 не оставляет своих временных политик. Политики более поздних миграций (0542, решение 0566) не в счёт.
  const later = new Set(['hdc_settings_staff_timing_select']);
  expect((await policies('hdc_settings')).filter((p) => !later.has(p.polname))).toEqual(before.settings);
  expect(await policies('hdc_audit_log')).toEqual(before.audit);
  expect((await pools.root.query(`select polname from pg_policy where polname like '%owner_migrate'`)).rows).toEqual([]);
  expect((await pools.root.query(`select relforcerowsecurity from pg_class where relname = any ($1)`, [['hdc_settings', 'hdc_audit_log']])).rows.every((r) => r.relforcerowsecurity)).toBe(true);
  // Удаления обращений нет: настройки для него не появилось.
  expect((await pools.root.query(`select code from hdc_settings where code like 'retention.%'`)).rows).toEqual([{ code: 'retention.client_data_enabled' }]);

  // Ночная задача после миграций идёт не пробным прогоном: файл обращения, закрытого больше года назад, удалён и
  // помечен expired, файл обращения, закрытого 100 дней назад, остаётся.
  const storage = new MemoryStorage();
  setStorageForTests(storage);
  setLogSinkForTests(() => undefined);
  const f = await seedTwoOrgs();
  // Как closedWithFile в retention.test.ts: чистый файл клиента из набора, обращение закрыто days суток назад.
  const closedWithFile = async (ticketId: string, orgId: string, days: number) => {
    await pools.root.query(`update hdt_tickets set status = 'closed', resolved_on = now() - make_interval(days => $2), closed_on = now() - make_interval(days => $2), resolution_type = 'solved' where ticket_id = $1`, [ticketId, days]);
    const id = (await pools.root.query(`select attachment_id from hdt_attachments where ticket_id = $1 and scan_status = 'clean' and not is_internal limit 1`, [ticketId])).rows[0].attachment_id as string;
    await storage.put(`files/${orgId}/${id}`, Buffer.from('файл'), 'text/plain');
    await pools.root.query(`update hdt_attachments set storage_key = $2 where attachment_id = $1`, [id, `files/${orgId}/${id}`]);
    return id;
  };
  const old = await closedWithFile(f.tickets.aOrg.ticketId, f.orgA.orgId, 366);
  const young = await closedWithFile(f.tickets.bOrg.ticketId, f.orgB.orgId, 100);
  const report = await runClientDataRetention(SYSTEM);
  expect(report).toMatchObject({ mode: 'delete', ticketsDeleted: 0 });
  expect((await pools.root.query(`select scan_status from hdt_attachments where attachment_id = $1`, [old])).rows[0].scan_status).toBe('expired');
  expect(await storage.head(`files/${f.orgA.orgId}/${old}`)).toBeFalsy();
  expect((await pools.root.query(`select scan_status from hdt_attachments where attachment_id = $1`, [young])).rows[0].scan_status).toBe('clean');
  expect(await storage.head(`files/${f.orgB.orgId}/${young}`)).toBeTruthy();
}, 120_000);

// Свой предел: под нагрузкой полного прогона 26 с при пределе набора 30 с (план AU2, И3-4).
test('migration 0292 keeps the previous value in the audit row: an explicit dry run (false) set before it is recorded as from', async () => {
  await dropMigratedObjects();
  await upTo('0292');
  await pools.root.query(`insert into hdc_settings (code, value) values ('retention.client_data_enabled', 'false'::jsonb)`);
  await migrate();
  expect((await pools.root.query(`select value from hdc_settings where code = 'retention.client_data_enabled'`)).rows).toEqual([{ value: true }]);
  expect((await pools.root.query(`select diff from hdc_audit_log where action = 'settings.changed' and object_id = 'retention.client_data_enabled'`)).rows).toEqual([
    { diff: { on: true, from: false, migration: '0292', reason: 'решение 0296, ответ 7' } },
  ]);
}, 120_000);
