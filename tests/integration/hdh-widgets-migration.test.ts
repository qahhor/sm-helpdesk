import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { migrate } from '../../scripts/db/migrate.mjs';
import { dropMigratedObjects, pools } from './helpers/db';

// Решения 0342 и 0343: прежние чаты сайта получают ключ встраивания в 0321 (запись под временной политикой владельца),
// ограничение ключа c7 добавлено NOT VALID и проверено в 0323; принуждение RLS на месте, временных политик не осталось.

// Свой предел: тест откатывает схему базы воркера, обрыв по пределу набора 30 с под нагрузкой оставлял её старой и ронял следующие файлы (план AU2, И3-4).
test('0321 gives existing site chats an embed key under FORCE RLS, 0323 validates the key constraint', async () => {
  await dropMigratedObjects();
  const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < '0321')) cpSync(join('drizzle', name), join(dir, name));
  await migrate({ dir });
  for (const [kind, name] of [['webchat_site', 'Сайт 1'], ['webchat_site', 'Сайт 2'], ['pbx', 'АТС']])
    await pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash) values ($1, $2, encode(sha256($3::bytea), 'hex'))`, [kind, name, name]);

  await migrate();

  const rows = (await pools.root.query(`select kind, embed_key from hdh_accounts order by kind, name`)).rows as { kind: string; embed_key: string | null }[];
  expect(rows.map((r) => [r.kind, r.embed_key === null ? null : /^[0-9a-f]{32}$/.test(r.embed_key)])).toEqual([
    ['pbx', null],
    ['webchat_site', true],
    ['webchat_site', true],
  ]);
  expect(new Set(rows.map((r) => r.embed_key)).size).toBe(3);
  const c7 = await pools.root.query(`select convalidated from pg_constraint where conname = 'hdh_accounts_c7'`);
  expect(c7.rows[0].convalidated).toBe(true);
  const force = await pools.root.query(`select relforcerowsecurity from pg_class where oid = 'public.hdh_accounts'::regclass`);
  expect(force.rows[0].relforcerowsecurity).toBe(true);
  expect((await pools.root.query(`select polname from pg_policy where polname like '%owner_migrate'`)).rows).toEqual([]);
}, 120_000);
