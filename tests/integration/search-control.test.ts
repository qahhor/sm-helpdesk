import { afterEach, expect, test } from 'vitest';
import { getEnv } from '@/env';
import { requestSearchIndex, searchIndexSnapshot } from '@/modules/hdc/api';
import { checkSearchSetting, saveSearchSetting, searchSettingsText } from '@/modules/hdk/api/search-settings';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Меняем только режим. Реальный сервис не вызывается, работаем с очередями PostgreSQL.
const originalProvider = getEnv().SEARCH_PROVIDER;
afterEach(() => { getEnv().SEARCH_PROVIDER = originalProvider; });

test('проверка не записывает набор, без Typesense нет отправки или перестройки', async () => {
  getEnv().SEARCH_PROVIDER = 'postgres';
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const initial = await searchSettingsText(admin);
  expect(checkSearchSetting(admin, { kind: 'synonyms', text: '# пример\n\nслово' })).toEqual({ ok: false, line: 3 });
  expect(checkSearchSetting(admin, { kind: 'stems', text: 'soha = test' })).toEqual({ ok: true });
  expect(await searchSettingsText(admin)).toEqual(initial);
  expect(await searchIndexSnapshot(admin)).toMatchObject({ provider: 'postgres', queue: null });
  await expect(requestSearchIndex(admin, { task: 'sync' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('поиск: права, свежий вход, подтверждение, атомарная отправка, отказ от дубля, журнал без текстов', async () => {
  getEnv().SEARCH_PROVIDER = 'typesense';
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const other = staffCtx(f.l1);
  const request = { task: 'reindex', collection: 'ideas', confirm: true };
  await expect(searchIndexSnapshot(other)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(requestSearchIndex(other, request)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(requestSearchIndex({ ...admin, freshAuthAt: null }, request)).rejects.toMatchObject({ code: 'stale_session' });
  for (const invalid of [{ ...request, confirm: false }, { ...request, collection: 'orgs,people' }, { task: 'other' }]) {
    await expect(requestSearchIndex(admin, invalid)).rejects.toMatchObject({ code: 'invalid_input' });
  }
  await saveSearchSetting(admin, { kind: 'synonyms', text: 'склад, ombor' });
  const before = await searchIndexSnapshot(admin);
  expect(before.provider).toBe('typesense');
  expect(before.queue?.pending).toBeGreaterThan(0);
  await requestSearchIndex(admin, { task: 'sync' });
  expect((await searchIndexSnapshot(admin)).queue?.pending).toBe((before.queue?.pending ?? 0) + 3);
  await expect(requestSearchIndex(admin, { task: 'sync' })).rejects.toMatchObject({ code: 'rate_limited' });
  await requestSearchIndex(admin, request);
  await expect(requestSearchIndex(admin, request)).rejects.toMatchObject({ code: 'rate_limited' });
  const status = await searchIndexSnapshot(admin);
  expect(status.rebuild).toMatchObject({ state: 'created', collections: ['ideas'] });
  const jobs = await pools.root.query("select data from pgboss.job where name = 'search.reindex'");
  expect(jobs.rows).toEqual([{ data: { collections: 'ideas' } }]);
  const audit = await pools.root.query("select actor_id, action, diff from hdc_audit_log where action in ('search.sync_requested', 'search.reindex_requested') order by created_on");
  expect(audit.rows).toEqual([
    { actor_id: admin.actor.userId, action: 'search.sync_requested', diff: { sets: 3 } },
    { actor_id: admin.actor.userId, action: 'search.reindex_requested', diff: { collection: 'ideas' } },
  ]);
});
