import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft } from '@/modules/hdk/api/editor';
import { processKbImport, startKbImport } from '@/modules/hdk/api/imports';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { member, READY, revisionOf } from './helpers/kb-flow';
import { type ReaderStaff, readerStaff, section } from './helpers/kb-reader';

// План HDK3, А7 и А2: импорт кладёт черновики в выбранный раздел; "Новая статья" не копит пустые черновики.

let staff: ReaderStaff;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  setStorageForTests(new MemoryStorage());
  staff = await readerStaff();
});
afterEach(() => {
  setJobQueueForTests(null);
  setStorageForTests(null);
});

const FILE = { source: 'markdown', spaceCode: 'help', locale: 'ru', filename: 'lesson.md', bytes: Buffer.from('# Урок\n\nПрочитайте.\n') };
const sectionsOf = async (runId: string) =>
  (await pools.root.query(`select a.section_id from hdk_import_items i join hdk_articles a using (article_id) where i.run_id = $1`, [runId])).rows;

test('черновик ложится в выбранный раздел; раздел другой базы и чужой уровень отклонены без запуска', async () => {
  const manager = staffCtx(await member('agent_l2', 5, ['help']));
  const own = await section(staff, 'help', { ru: 'Касса' });
  const other = await section(staff, 'internal', { ru: 'Первая линия' });
  const runId = await startKbImport(manager, { ...FILE, sectionId: own.sectionId });
  await processKbImport(manager, runId);
  expect(await sectionsOf(runId)).toEqual([{ section_id: own.sectionId }]);
  await expect(startKbImport(manager, { ...FILE, sectionId: other.sectionId })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(startKbImport(staffCtx(await member('agent_l1', 2, ['help'])), { ...FILE, sectionId: own.sectionId })).rejects.toMatchObject({ code: 'forbidden' });
  expect((await pools.root.query(`select count(*)::int as n from hdk_import_runs`)).rows).toEqual([{ n: 1 }]);
});

test('раздел удалили до обработки: черновик без раздела', async () => {
  const manager = staffCtx(await member('agent_l2', 5, ['help']));
  const own = await section(staff, 'help', { ru: 'Склад' });
  const runId = await startKbImport(manager, { ...FILE, sectionId: own.sectionId });
  await pools.root.query(`delete from hdk_sections where section_id = $1`, [own.sectionId]);
  await processKbImport(manager, runId);
  expect(await sectionsOf(runId)).toEqual([{ section_id: null }]);
});

test('нетронутый черновик открывается снова; после правки, в другом разделе и у другого автора создаётся новый', async () => {
  const [one, two] = [staffCtx(await member('agent_l1', 2, ['help'])), staffCtx(await member('agent_l1', 2, ['help']))];
  const place = await section(staff, 'help', { ru: 'Быстрое' });
  const quick = (ctx: typeof one, sectionId?: string) => createDraftArticle(ctx, { locale: 'ru', title: '', audience: 'clients', type: 'instruction', spaceCode: 'help', ...(sectionId ? { sectionId } : {}), doc: READY }, { reuseUntouched: true });
  const first = await quick(one);
  expect((await quick(one)).number).toBe(first.number);
  expect((await quick(one, place.sectionId)).number).not.toBe(first.number);
  expect((await quick(two)).number).not.toBe(first.number);
  await saveSolutionDraft(one, { number: first.number, locale: 'ru', versionId: first.versionId, title: 'Начал писать', doc: READY, revision: await revisionOf(first.versionId) });
  expect((await quick(one)).number).not.toBe(first.number);
});
