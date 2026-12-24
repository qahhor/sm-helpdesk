import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { migrate } from '../../scripts/db/migrate.mjs';
import { dropMigratedObjects, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Только база отдельного процесса Testcontainers. Проверяем именно переход с версии в HEAD.
test('RDY1. Непустая 0593, конкурентные индексы, перезапись и повтор мигратора', { timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rdy1-release-'));
  const scripts = readdirSync('drizzle').filter((file) => file.endsWith('.sql')).sort();
  const copyThrough = (end: string) => {
    for (const name of scripts) if (name.slice(0, 4) <= end) copyFileSync(join('drizzle', name), join(dir, name));
  };
  const journal = async () => (await pools.owner.query('select name, checksum from migrations.applied order by name')).rows;
  try {
    await dropMigratedObjects();
    copyThrough('0593');
    await migrate({ dir });
    await seedTwoOrgs();
    await pools.root.query(`insert into hdk_search_documents (ref_id, kind, locale, title, body_text, audience)
      select uuidv7(), 'idea', 'en', 'Release ' || n, 'Example', 'clients' from generate_series(1, 100) n`);
    const before = await journal();
    expect(before.at(-1)?.name).toMatch(/^0593_/);
    copyThrough('0599');
    expect((await migrate({ dir })).applied).toBe(6);
    const started = performance.now();
    copyThrough('0600');
    expect((await migrate({ dir })).applied).toBe(1);
    const elapsed = Math.round(performance.now() - started);
    const tail = scripts.filter(name => name.slice(0, 4) > '0600');
    expect(tail[0]).toMatch(/^0601_/);
    copyThrough('9999');
    expect((await migrate({ dir })).applied).toBe(tail.length);
    await pools.owner.query('analyze hdk_search_documents');
    const checked = await journal();
    const options = await pools.owner.query(`select reloptions from pg_class
      where oid = 'public.hdk_search_documents'::regclass`);
    expect(options.rows[0].reloptions ?? []).toContain('toast_tuple_target=6500');
    expect(checked.slice(0, before.length)).toEqual(before);
    expect(checked.slice(before.length).map((row) => row.name)).toEqual(scripts.filter((name) => name.slice(0, 4) > '0593'));
    expect((await migrate({ dir })).applied).toBe(0);
    expect(await journal()).toEqual(checked);
    const indexes = await pools.owner.query(`select count(*)::int as n from pg_index
      where indisready and indisvalid and indexrelid in ('auth.user_codes_idx'::regclass, 'auth.user_fold_idx'::regclass,
      'public.hdu_org_codes_idx'::regclass, 'public.hdu_org_fold_idx'::regclass)`);
    expect(indexes.rows[0].n).toBe(4);
    const result = await pools.root.query(`select count(*)::int as n, count(title_mask)::int as masks,
      count(title_trigrams)::int as sizes from hdk_search_documents where title like 'Release %'`);
    expect(result.rows[0]).toEqual({ n: 100, masks: 100, sizes: 100 });
    console.info('RDY1 0600, время прохода мигратора на 100 документах, мс', elapsed);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
