import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { archiveSolution, publishSolution } from '@/modules/hdk/api/publish';
import { startManualTranslation } from '@/modules/hdk/api/translations';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import type { Fixture } from './isolation/fixture';
import { seedEverything } from './isolation/seed-everything';

// Копия для читателей до и после выноса шага 5 публикации в buildCopyTx (веха K1, задача 0). Снимок записан на коде до
// рефакторинга: публикация оригинала с изображением и ссылкой, перевод, новая публикация оригинала, архив и возврат
// из архива с восстановлением копии перевода. Идентификаторы и время в снимке заменены метками.

let f: Fixture;
let moduleId: string;

const p = (id: string, text: string, marks?: object[]) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text, ...(marks ? { marks } : {}) }] });
const step = (id: string, text: string, extra: object[] = []) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text), ...extra] });
const doc = (...blocks: object[]) => ({ version: 1 as const, blocks });

beforeEach(async () => {
  f = await seedEverything();
  setJobQueueForTests(new MemoryJobQueue());
  setStorageForTests(new MemoryStorage());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('copy-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0]
    .module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setStorageForTests(null);
});

/** Строки hdk_published статьи по языку; идентификаторы метками по порядку появления, время и подписи правки убраны. */
async function snapshotCopies(articleId: string, number: number): Promise<unknown> {
  const rows = (await pools.root.query(`select * from hdk_published where article_id = $1 order by locale`, [articleId])).rows as Record<string, unknown>[];
  const labels = new Map<string, string>([[articleId, 'article'], [moduleId, 'module']]);
  const label = (id: string) => {
    const key = id.toLowerCase();
    if (!labels.has(key)) labels.set(key, `id${labels.size - 1}`);
    return labels.get(key)!;
  };
  const stable = rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === 'published_id' || /_(on|by)$/.test(key)) continue;
      out[key] = key === 'article_number' ? (Number(value) === number ? 'number' : value) : value;
    }
    return out;
  });
  return JSON.parse(JSON.stringify(stable).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (id) => label(id)));
}

async function current(number: number, locale: 'ru' | 'en') {
  const s = await solutionEditorState(staffCtx(f.l1), { number, locale });
  if (!s) throw new Error('нет языка');
  return s.current;
}

test('copy built by buildCopyTx equals the copy before the refactor', async () => {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток не списывается', audience: 'clients', moduleId, doc: doc(p('pwhat00001', 'Текст')) });
  const file = (
    await pools.root.query(
      // С вехи K1 (задача 4) изображение это строка медиатеки в пространстве статьи.
      `insert into hdk_media (media_id, space_id, storage_key, file_name, mime, size, scan_status) select g.id, space_id, 'files/kb/media/' || g.id, 'shot.png', 'image/png', 12, 'clean' from hdk_articles, (select uuidv7() as id) g where article_id = $1 returning media_id`,
      [created.articleId],
    )
  ).rows[0].media_id as string;
  const body = doc(
    p('pwhat00001', 'Остаток не списывается, смотрите', [{ type: 'link', attrs: { href: 'https://docs.smartup.uz/stock' } }]),
    step('step000001', 'Откройте раздел Склад', [{ type: 'image', attrs: { id: 'image00001', fileId: file, alt: 'Склад' } }]),
    step('step000002', 'Нажмите Провести'),
  );
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const steps: Record<string, unknown> = {};

  // 1. Публикация оригинала.
  let ru = await current(created.number, 'ru');
  const saved = await saveSolutionDraft(staffCtx(f.l1), { number: created.number, locale: 'ru', versionId: ru.versionId, revision: ru.revision, title: 'Остаток не списывается', doc: body });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  expect(await publishSolution(l2, { number: created.number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, confirmFindings: true })).toMatchObject({ status: 'published' });
  steps.original = await snapshotCopies(created.articleId, created.number);

  // 2. Перевод сотрудника на английский.
  expect(await startManualTranslation(staffCtx(f.l1), { number: created.number, locale: 'en' })).toBe('started');
  const en = await current(created.number, 'en');
  const enDoc = doc(
    p('pwhat00001', 'Stock is not written off, see', [{ type: 'link', attrs: { href: 'https://docs.smartup.uz/stock' } }]),
    step('step000001', 'Open the Warehouse section', [{ type: 'image', attrs: { id: 'image00001', fileId: file, alt: 'Warehouse' } }]),
    step('step000002', 'Click Post'),
  );
  const enSaved = await saveSolutionDraft(staffCtx(f.l1), { number: created.number, locale: 'en', versionId: en.versionId, revision: en.revision, title: 'Stock is not written off', doc: enDoc, summary: 'Stock is recalculated at night.' });
  if (enSaved.status !== 'saved') throw new Error('не сохранено');
  expect(await publishSolution(l2, { number: created.number, locale: 'en', versionId: enSaved.versionId, revision: enSaved.revision, confirmFindings: true })).toMatchObject({ status: 'published' });
  steps.translation = await snapshotCopies(created.articleId, created.number);

  // 3. Новая публикация оригинала: копия перевода отстаёт.
  ru = await current(created.number, 'ru');
  const v2 = await saveSolutionDraft(staffCtx(f.l1), { number: created.number, locale: 'ru', versionId: ru.versionId, revision: ru.revision, title: 'Остаток не списывается, версия 2', doc: body });
  if (v2.status !== 'saved') throw new Error('не сохранено');
  expect(await publishSolution(l2, { number: created.number, locale: 'ru', versionId: v2.versionId, revision: v2.revision, confirmFindings: true })).toMatchObject({ status: 'published' });
  steps.republished = await snapshotCopies(created.articleId, created.number);

  // 4. Архив и возврат из архива: копия перевода восстанавливается (restoreTranslationCopiesTx).
  await archiveSolution(l2, { number: created.number });
  steps.archived = await snapshotCopies(created.articleId, created.number);
  ru = await current(created.number, 'ru');
  expect(await publishSolution(l2, { number: created.number, locale: 'ru', versionId: ru.versionId, revision: ru.revision, confirmFindings: true })).toMatchObject({ status: 'published' });
  steps.restored = await snapshotCopies(created.articleId, created.number);

  expect(steps).toMatchSnapshot();
});
