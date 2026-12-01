import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { staffSolutionFileResponse } from '@/modules/hdk/api/files';
import { staffCtx } from './helpers/auth';
import { asActor, pools, system } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Волна W15, проход исправлений (решение 0228, пункт 1; находка репетиции B2.2, решение 0227, пункт 6): прежний код
// (до миграции 0148) после отката на один выпуск работает на базе с медиатекой. Он кладёт снимок экрана в
// hdk_article_files и ставит его идентификатор в документ черновика; триггер использований искал файл только в
// hdk_media, и черновик не сохранялся. Миграция 0179 повторяет строку прежнего кода в медиатеке (тот же
// идентификатор, пространство статьи), поэтому проверка видимости в триггере использований осталась прежней.
//
// Прежний код в тест не загрузить: его запросы повторены как есть (createFileTx и finish в коммите cdf23eb).

let f: Fixture;
let storage: MemoryStorage;
let moduleId: string;
let serial = 0;
const newId = () => `rb${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const docWith = (fileId: string | null) => ({
  version: 1 as const,
  blocks: [
    p('Остаток не списывается при проведении заказа'),
    { type: 'step' as const, attrs: { id: newId() }, content: [p('Откройте раздел Склад'), ...(fileId ? [{ type: 'image' as const, attrs: { id: newId(), fileId, alt: null } }] : [])] },
  ],
});
const rows = (actor: Actor, query: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(query, params)).then((r) => r.rows);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(24).fill(7)]);

beforeEach(async () => {
  f = await seedTwoOrgs();
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад"}') returning module_id`, [`rb-${Date.now()}-${Math.random()}`])).rows[0]
    .module_id as string;
});
afterEach(() => {
  setStorageForTests(null);
  setJobQueueForTests(null);
});

async function draft(audience: 'clients' | 'internal' = 'clients') {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: `Остаток не списывается ${++serial}`, audience, moduleId, doc: docWith(null) });
  const row = (await pools.root.query(`select a.article_id, a.space_id, a.number, t.draft_version_id from hdk_articles a join hdk_article_translations t using (article_id) where a.article_id = $1`, [created.articleId])).rows[0];
  return { articleId: row.article_id as string, spaceId: row.space_id as string, number: Number(row.number), versionId: row.draft_version_id as string };
}

/** Загрузка файла прежним кодом: строка в карантине с ключом из идентификатора (createFileTx, коммит cdf23eb). */
const oldUpload = async (actor: Actor, articleId: string, size = 64) =>
  (
    await rows(
      actor,
      `insert into hdk_article_files (file_id, article_id, storage_key, file_name, mime, size, scan_status)
       select id, $1::uuid, 'quarantine/kb/' || id, 'shot.png', 'image/png', $2, 'pending' from (select uuidv7() as id) as generated returning file_id`,
      [articleId, size],
    )
  )[0].file_id as string;
/** Сохранение черновика прежним кодом: документ версии с узлом image. */
const oldSave = (actor: Actor, versionId: string, fileId: string) => rows(actor, `update hdk_article_versions set doc = $1 where version_id = $2 returning version_id`, [JSON.stringify(docWith(fileId)), versionId]);

test('previous code saves a draft with a new screenshot on a database that has the media library', async () => {
  const a = await draft();
  const fileId = await oldUpload(f.l1.actor, a.articleId);

  // До миграции 0179 здесь отказ "Медиатека: изображение ... не найдено или не видно".
  expect(await oldSave(f.l1.actor, a.versionId, fileId)).toHaveLength(1);

  // Строка прежнего кода повторена в медиатеке: тот же идентификатор и ключ, пространство статьи, автор.
  const media = (await pools.root.query(`select * from hdk_media where media_id = $1`, [fileId])).rows[0];
  expect(media).toMatchObject({ space_id: a.spaceId, storage_key: `quarantine/kb/${fileId}`, file_name: 'shot.png', mime: 'image/png', size: 64, scan_status: 'pending', created_by: f.l1.userId, audience: null });
  expect((await pools.root.query(`select version_id, article_id from hdk_media_usages where media_id = $1`, [fileId])).rows).toEqual([{ version_id: a.versionId, article_id: a.articleId }]);

  // Проверка антивирусом прежнего кода (система): итог, постоянный ключ и хеш доходят до медиатеки.
  const key = `files/kb/${a.articleId}/${fileId}`;
  await rows(system, `update hdk_article_files set scan_status = 'clean', storage_key = $1, sha256 = $2 where file_id = $3 and scan_status = 'pending'`, [key, 'a'.repeat(64), fileId]);
  expect((await pools.root.query(`select storage_key, scan_status, sha256 from hdk_media where media_id = $1`, [fileId])).rows[0]).toEqual({ storage_key: key, scan_status: 'clean', sha256: 'a'.repeat(64) });

  // После возврата нового кода снимок, загруженный во время отката, открывается в редакторе.
  await storage.put(key, PNG, 'image/png');
  expect((await staffSolutionFileResponse(staffCtx(f.l1), { number: String(a.number), fileId })).status).toBe(200);
});

test('previous code keeps its 10 MB limit, the media library keeps 5 MB for its own uploads', async () => {
  const a = await draft();
  const fileId = await oldUpload(f.l1.actor, a.articleId, 9 * 1024 * 1024);
  expect(await oldSave(f.l1.actor, a.versionId, fileId)).toHaveLength(1);
  expect((await pools.root.query(`select size from hdk_media where media_id = $1`, [fileId])).rows[0].size).toBe(9 * 1024 * 1024);
  // Загрузка самой медиатеки без строки прежнего кода: предел 5 МБ на месте.
  await expect(
    rows(
      f.l1.actor,
      `insert into hdk_media (media_id, space_id, storage_key, file_name, mime, size, scan_status)
       select id, $1::uuid, 'quarantine/kb/' || id, 'big.png', 'image/png', $2, 'pending' from (select uuidv7() as id) as generated`,
      [a.spaceId, 6 * 1024 * 1024],
    ),
  ).rejects.toThrow(/больше 5 МБ/);
});

test('the visibility check of the usages trigger is not weakened', async () => {
  const mine = await draft();
  // Файл чужой статьи, которого в медиатеке нет (строка без актора, как данные до 0150 с удалённым изображением):
  // идентификатор из hdk_article_files сам по себе в документ не проходит.
  const other = await draft('internal');
  const stray = (
    await pools.root.query(`insert into hdk_article_files (article_id, storage_key, file_name, mime, size, scan_status) values ($1, 'files/kb/x/' || uuidv7(), 'a.png', 'image/png', 10, 'clean') returning file_id`, [
      other.articleId,
    ])
  ).rows[0].file_id as string;
  expect((await pools.root.query(`select count(*)::int as n from hdk_media where media_id = $1`, [stray])).rows[0].n).toBe(0);
  await expect(oldSave(f.l1.actor, mine.versionId, stray)).rejects.toThrow(/не найдено или не видно/);

  // Клиент файл не загружает и в медиатеку ничего не кладёт.
  await expect(oldUpload(f.aUser.actor, mine.articleId)).rejects.toThrow(/row-level security/);
  expect((await pools.root.query(`select count(*)::int as n from hdk_media`)).rows[0].n).toBe(0);

  // Система меняет только итог, ключ и хеш; строка медиатеки, которой нет, не появляется.
  await rows(system, `update hdk_article_files set scan_status = 'rejected' where file_id = $1`, [stray]);
  expect((await pools.root.query(`select count(*)::int as n from hdk_media`)).rows[0].n).toBe(0);
});
