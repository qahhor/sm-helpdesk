import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { migrate } from '../../scripts/db/migrate.mjs';
import { dropMigratedObjects, pools } from './helpers/db';

// Решение 0343: миграции 0320 и 0321 переносили данные каналов под FORCE ROW LEVEL SECURITY без политик для hub_owner.
// UPDATE и DELETE видели 0 строк: прежние аккаунты не становились основными, а база со строками внутренних номеров
// падала на NOT NULL. Исправленная 0320 переносит данные под временными политиками владельца внутри своей транзакции
// (как 0141), FORCE не снимается; там, где прежняя 0320 прошла,
// журнал получает новую сумму, а 0322 досылает основной аккаунт.

// Каждый тест прогоняет все миграции с нуля два-три раза: под нагрузкой полного прогона дольше 30 секунд, поэтому
// свой предел 120 секунд (план AU2, И3-4).
const OLD_0320 = '66cba8c325cb706fb3fa7c8cefea8e4c17f38ec5f37005ac20cc1fb9186939c3';

const upTo = async (prefix: string): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
  await migrate({ dir });
};
const seedAccounts = async (kinds: string[]): Promise<void> => {
  for (const kind of kinds)
    await pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash) values ($1, $2, encode(sha256($3::bytea), 'hex'))`, [kind, kind, kind]);
};
const accounts = async () =>
  (await pools.root.query(`select kind, is_primary from hdh_accounts order by kind`)).rows;
const forced = async (table: string) =>
  (await pools.root.query(`select relforcerowsecurity from pg_class where oid = $1::regclass`, [`public.${table}`])).rows[0].relforcerowsecurity;

test('0320 moves channel data under FORCE RLS: accounts become primary, extensions get their PBX', async () => {
  await dropMigratedObjects();
  await upTo('0320');
  await seedAccounts(['pbx', 'telegram_bot']);
  const userId = (
    await pools.root.query(`insert into auth."user" (name, email, "emailVerified") values ('Сотрудник', 'ext-0343@smartup.example', true) returning id`)
  ).rows[0].id as string;
  await pools.root.query(`insert into hdh_staff_extensions (user_id, extension) values ($1, '101')`, [userId]);

  await migrate();

  expect(await accounts()).toEqual([
    { kind: 'pbx', is_primary: true },
    { kind: 'telegram_bot', is_primary: true },
  ]);
  const ext = await pools.root.query(
    `select e.extension, a.kind from hdh_staff_extensions e join hdh_accounts a using (account_id) where e.user_id = $1`,
    [userId],
  );
  expect(ext.rows).toEqual([{ extension: '101', kind: 'pbx' }]);
  expect(await forced('hdh_accounts')).toBe(true);
  expect(await forced('hdh_staff_extensions')).toBe(true);
  expect((await pools.root.query(`select polname from pg_policy where polname like '%owner_migrate'`)).rows).toEqual([]);
}, 120_000);

test('where the first 0320 already ran, the journal takes the new checksum and 0322 repairs primaries', async () => {
  await dropMigratedObjects();
  await upTo('0320');
  await seedAccounts(['pbx', 'telegram_bot', 'webchat_site']);
  await upTo('0321');
  // Состояние после прежней 0320: признак не проставлен, в журнале её контрольная сумма.
  await pools.root.query(`update hdh_accounts set is_primary = false`);
  await pools.root.query(`update migrations.applied set checksum = $1 where name = '0320_hdh_multi_accounts.sql'`, [OLD_0320]);

  await migrate();

  expect(await accounts()).toEqual([
    { kind: 'pbx', is_primary: true },
    { kind: 'telegram_bot', is_primary: true },
    { kind: 'webchat_site', is_primary: true },
  ]);
  const journal = await pools.root.query(`select checksum from migrations.applied where name = '0320_hdh_multi_accounts.sql'`);
  expect(journal.rows[0].checksum).not.toBe(OLD_0320);
  expect(await forced('hdh_accounts')).toBe(true);

  // Повтор ничего не меняет, а другая сумма для 0320 по-прежнему ошибка.
  expect((await migrate()).applied).toBe(0);
  await pools.root.query(`update migrations.applied set checksum = 'ffff' where name = '0320_hdh_multi_accounts.sql'`);
  await expect(migrate()).rejects.toThrow(/0320_hdh_multi_accounts\.sql изменён после применения/);
  await pools.root.query(`update migrations.applied set checksum = $1 where name = '0320_hdh_multi_accounts.sql'`, [OLD_0320]);
  await migrate();
}, 120_000);
