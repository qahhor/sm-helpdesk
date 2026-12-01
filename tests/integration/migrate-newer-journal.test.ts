import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { migrate } from '../../scripts/db/migrate.mjs';
import { pools } from './helpers/db';

// Решение 0228, пункт 2. Каталог миграций прежнего выпуска на базе нового: migrate отказывает и ничего не меняет.
// На этом стоит порядок отката дальше одного выпуска (docs/runbooks/rollback.md, раздел 3): deploy.sh rollback <тег>
// миграции не запускает, а deploy.sh deploy <старый тег> отказывает до сборки. Проверку в migrate не ослабляем: при
// обычной выкладке она ловит потерянный файл миграции.

test('migrations of an older release refuse a database that has newer migrations, the journal stays as it was', async () => {
  await migrate();
  const journal = (await pools.root.query(`select name, checksum from migrations.applied order by name`)).rows;
  const older = mkdtempSync(join(tmpdir(), 'hub-older-release-'));
  const files = readdirSync('drizzle').filter((file) => file.endsWith('.sql')).sort();
  const dropped = files.at(-1)!;
  for (const name of files.slice(0, -1)) cpSync(join('drizzle', name), join(older, name));

  await expect(migrate({ dir: older })).rejects.toThrow(`Миграция ${dropped} применена к базе, но файла в каталоге нет`);
  expect((await pools.root.query(`select name, checksum from migrations.applied order by name`)).rows).toEqual(journal);
});
