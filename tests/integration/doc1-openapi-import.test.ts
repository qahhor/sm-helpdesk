import { readFileSync } from 'node:fs';
import { importReview } from '@/modules/hdk/api/content-review';
import { afterEach, expect, test } from 'vitest';
import { setJobQueueForTests } from '@/modules/hdc/testing';
import { getKbImport, processKbImport, startKbImport } from '@/modules/hdk/api/imports';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { member } from './helpers/kb-flow';

// DOC1-3 (решение 0490): импорт OpenAPI создаёт черновики API-справочника (ничего не публикуется), ключи в примерах
// скрыты, неверный файл пропускается с понятной причиной. Источник openapi проходит ограничение hdk_import_runs_c1.

afterEach(() => setJobQueueForTests(null));

const sample = readFileSync(new URL('../fixtures/openapi/smartup-sample.yaml', import.meta.url));

test('спецификация YAML даёт черновики по группам, без публикации и без ключей из примеров', async () => {
  const manager = staffCtx(await member('agent_l2', 5, ['help']));
  const runId = await startKbImport(manager, { source: 'openapi', spaceCode: 'help', locale: 'ru', filename: 'smartup-api.yaml', bytes: sample });
  await processKbImport(manager, runId);
  const run = await getKbImport(manager, runId);
  const report = await importReview(manager, {});
  expect(report.items.find((row) => row.id === runId)).toMatchObject({ linked: 4, published: 0 });
  expect(run).toMatchObject({ status: 'completed', counts: { created: 4, skipped: 0, failed: 0 } });
  const rows = (await pools.root.query(`select v.state, v.title, v.doc::text as doc from hdk_import_items i
    join hdk_article_versions v using (article_id) where i.run_id = $1 order by i.source_ref`, [runId])).rows as { state: string; title: string; doc: string }[];
  expect(rows.map((row) => row.state)).toEqual(['draft', 'draft', 'draft', 'draft']);
  expect(rows.map((row) => row.title).sort()).toEqual(['Smartup API (образец): обзор', 'Заказы', 'Клиенты', 'Прочие методы'].sort());
  const all = rows.map((row) => row.doc).join('\n');
  expect(all).toContain('"language": "json"');
  expect(all).not.toContain('sk-live-123');
  expect((await pools.root.query(`select count(*)::int as n from hdk_published p join hdk_import_items i using (article_id) where i.run_id = $1`, [runId])).rows[0].n).toBe(0);
});

test('файл не OpenAPI 3 пропускается с причиной openapi_invalid; чужое расширение отклоняется до запуска', async () => {
  const manager = staffCtx(await member('agent_l2', 5, ['help']));
  const runId = await startKbImport(manager, { source: 'openapi', spaceCode: 'help', locale: 'ru', filename: 'old.json', bytes: Buffer.from('{"swagger": "2.0", "paths": {}}') });
  await processKbImport(manager, runId);
  expect(await getKbImport(manager, runId)).toMatchObject({ counts: { created: 0, skipped: 1 }, items: [{ status: 'skipped', warnings: ['openapi_invalid'] }] });
  await expect(startKbImport(manager, { source: 'openapi', spaceCode: 'help', locale: 'ru', filename: 'api.md', bytes: sample })).rejects.toMatchObject({ code: 'invalid_input' });
});
