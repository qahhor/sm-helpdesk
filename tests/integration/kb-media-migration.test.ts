import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { MemoryStorage, setStorageForTests } from '@/modules/hdc/testing';
import { clientSolutionFileResponse } from '@/modules/hdk/api/client';
import { staffSolutionFileResponse } from '@/modules/hdk/api/files';
import { migrate } from '../../scripts/db/migrate.mjs';
import { clientCtx, staffCtx } from './helpers/auth';
import { dropMigratedObjects, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Веха K1, задача 4 (решение 4 плана K1, решение 0204): миграция 0150 переносит каждую строку hdk_article_files в
// медиатеку с тем же идентификатором, ключом, хешем, итогом антивируса и автором, пространство берёт у статьи, а
// использования собирает по документам версий. Новая база применяет 0150 раньше 0160 (политики чтения версий для
// владельца ещё нет): перенос идёт временными политиками своей транзакции, набор политик hdk_article_files прежний.

const upTo = async (prefix: string): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
  await migrate({ dir });
};
const policies = (table: string) =>
  pools.root
    .query(
      `select polname, polcmd, polroles::regrole[]::text, pg_get_expr(polqual, polrelid) as q, pg_get_expr(polwithcheck, polrelid) as c from pg_policy where polrelid = $1::regclass order by polname`,
      [table],
    )
    .then((r) => r.rows);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(24).fill(7)]);

afterEach(() => setStorageForTests(null));

// Свой предел: под нагрузкой полного прогона 25 с при пределе набора 30 с (план AU2, И3-4).
test('migration moves every article file to media with the same id and usages, documents keep working', async () => {
  await dropMigratedObjects();
  await upTo('0150');

  // Данные этапа 1: статья для клиентов с опубликованной версией и черновиком, два файла; у второй статьи файл без
  // ссылок из документов; в одном документе ссылка на выдуманный файл.
  const article = async (audience: string) =>
    (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ($1, 'ru') returning article_id, number, space_id`, [audience])).rows[0];
  const a = await article('clients');
  const b = await article('internal');
  const file = async (articleId: string, status: string, size = 64) =>
    (
      await pools.root.query(
        `insert into hdk_article_files (article_id, storage_key, file_name, mime, size, sha256, scan_status, created_by)
         values ($1, 'files/kb/tmp/' || uuidv7(), 'shot.png', 'image/png', $2, $3, $4, '11111111-1111-4111-8111-111111111111') returning file_id, storage_key, created_on`,
        [articleId, size, status === 'clean' ? 'a'.repeat(64) : null, status],
      )
    ).rows[0];
  const shown = await file(a.article_id, 'clean');
  const pending = await file(a.article_id, 'pending', 9 * 1024 * 1024);
  const orphan = await file(b.article_id, 'clean');
  await pools.root.query(`update hdk_article_files set storage_key = 'files/kb/' || article_id || '/' || file_id`);
  const img = (fileId: string, id: string) => ({
    type: 'image',
    attrs: { id, fileId, alt: null },
  });
  const docV1 = {
    version: 1,
    blocks: [
      {
        type: 'step',
        attrs: { id: 'stepmig001' },
        content: [{ type: 'paragraph', attrs: { id: 'pmig000001' } }, img(shown.file_id, 'imgmig0001')],
      },
    ],
  };
  const docV2 = {
    version: 1,
    blocks: [img(shown.file_id, 'imgmig0002'), img(pending.file_id, 'imgmig0003'), img('00000000-0000-4000-8000-000000000000', 'imgmig0004')],
  };
  const v1 = (
    await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Решение', $2, 'published') returning version_id`, [
      a.article_id,
      docV1,
    ])
  ).rows[0].version_id;
  const v2 = (
    await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 2, 'Решение', $2, 'draft') returning version_id`, [a.article_id, docV2])
  ).rows[0].version_id;
  await pools.root.query(`insert into hdk_article_translations (article_id, locale, published_version_id, draft_version_id, slug) values ($1, 'ru', $2, $3, 'reshenie')`, [a.article_id, v1, v2]);
  await pools.root.query(
    `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale, file_ids)
     values ($1, $2, 'ru', $3, 'clients', 'Решение', $4, 'Текст', 'reshenie', 'ru', $5)`,
    [a.article_id, a.number, v1, docV1, [shown.file_id]],
  );
  const filesPolicies = await policies('hdk_article_files');
  const files = (await pools.root.query(`select * from hdk_article_files order by file_id`)).rows;

  await migrate();

  // Каждая строка с тем же идентификатором, ключом, хешем, итогом проверки и автором; пространство статьи.
  const media = (await pools.root.query(`select * from hdk_media order by media_id`)).rows;
  expect(media.map((m) => m.media_id)).toEqual(files.map((row) => row.file_id));
  for (const row of files) {
    const moved = media.find((m) => m.media_id === row.file_id)!;
    expect(moved).toMatchObject({
      storage_key: row.storage_key,
      file_name: row.file_name,
      mime: row.mime,
      size: row.size,
      sha256: row.sha256,
      scan_status: row.scan_status,
      created_by: row.created_by,
      created_on: row.created_on,
      ocr_status: 'skipped',
      alt: {},
    });
    expect(moved.space_id).toBe(row.article_id === a.article_id ? a.space_id : b.space_id);
  }
  // Использования по документам версий; выдуманный файл и файл без ссылок использований не получили.
  const usages = (await pools.root.query(`select media_id, version_id from hdk_media_usages order by media_id, version_id`)).rows;
  expect(usages).toEqual(
    [
      { media_id: shown.file_id, version_id: v1 },
      { media_id: shown.file_id, version_id: v2 },
      { media_id: pending.file_id, version_id: v2 },
    ].sort((x, y) => (x.media_id + x.version_id).localeCompare(y.media_id + y.version_id)),
  );
  // Аудитория по опубликованной копии; у остальных пусто.
  expect(Object.fromEntries(media.map((m) => [m.media_id, m.audience]))).toEqual({
    [shown.file_id]: 'clients',
    [pending.file_id]: null,
    [orphan.file_id]: null,
  });
  // hdk_article_files и её политики нетронуты, временных политик не осталось, FORCE на месте.
  expect(await policies('hdk_article_files')).toEqual(filesPolicies);
  expect((await pools.root.query(`select polname from pg_policy where polname like '%owner_migrate'`)).rows).toEqual([]);
  expect((await pools.root.query(`select relforcerowsecurity from pg_class where relname in ('hdk_article_files', 'hdk_media', 'hdk_media_usages')`)).rows.every((r) => r.relforcerowsecurity)).toBe(
    true,
  );
  expect((await pools.root.query(`select count(*)::int as n from hdk_article_files`)).rows[0].n).toBe(3);

  // Документы работают: сотрудник и клиент получают файл по прежним адресам.
  const storage = new MemoryStorage();
  setStorageForTests(storage);
  await storage.put(media.find((m) => m.media_id === shown.file_id)!.storage_key, PNG, 'image/png');
  const f = await seedTwoOrgs();
  const staff = await staffSolutionFileResponse(staffCtx(f.l1), {
    number: String(a.number),
    fileId: shown.file_id,
  });
  expect(staff.status).toBe(200);
  expect(
    (
      await clientSolutionFileResponse(await clientCtx(f.aUser), {
        ref: String(a.number),
        fileId: shown.file_id,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await clientSolutionFileResponse(await clientCtx(f.aUser), {
        ref: String(a.number),
        fileId: pending.file_id,
      })
    ).status,
  ).toBe(404);
}, 120_000);

// Свой предел: под нагрузкой полного прогона 24 с при пределе набора 30 с (план AU2, И3-4).
test('0150 and 0154 also apply after later migrations, as on a database that already has K2', async () => {
  await dropMigratedObjects();
  const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  // База, на которой уже есть K2 (0160-0168): миграций новее 0168 на ней ещё нет, они идут после 0150 и 0154.
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && !file.startsWith('0150_') && !file.startsWith('0154_') && file < '0169')) cpSync(join('drizzle', name), join(dir, name));
  await migrate({ dir });
  const a = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id`)).rows[0];
  const id = (
    await pools.root.query(
      `insert into hdk_article_files (article_id, storage_key, file_name, mime, size, scan_status) values ($1, 'files/kb/x/y', 'a.png', 'image/png', 10, 'clean') returning file_id`,
      [a.article_id],
    )
  ).rows[0].file_id;
  // Ключ файла этапа 1 files/kb/<статья>/<файл>: другой ключ строка медиатеки держать не может (hdk_media_c13, 0169).
  await pools.root.query(`update hdk_article_files set storage_key = 'files/kb/' || article_id || '/' || file_id where file_id = $1`, [id]);
  await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Т', $2, 'draft')`, [
    a.article_id,
    {
      version: 1,
      blocks: [{ type: 'image', attrs: { id: 'imglate001', fileId: id, alt: null } }],
    },
  ]);
  await migrate();
  expect((await pools.root.query(`select media_id, ocr_status from hdk_media`)).rows).toEqual([{ media_id: id, ocr_status: 'skipped' }]);
  expect((await pools.root.query(`select count(*)::int as n from hdk_media_usages`)).rows[0].n).toBe(1);
}, 120_000);
