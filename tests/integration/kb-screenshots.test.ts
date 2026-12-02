import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { currentProductVersionSetting, saveCurrentProductVersion } from '@/modules/hdk/api/screenshots';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Снимки из старой версии Smartup (веха K5, поток Г, задача 13; UX-W-19, решение 19 плана K5, ответ владельца 0245).
// Пункт готовности screenshots предупреждает о снимке медиатеки из версии старше текущей или без версии и публикацию не
// закрывает. Текущую версию задаёт администратор со свежим входом, смена пишет settings.changed той же транзакцией.
// Функция базы отдаёт настройку только системе и сотруднику с доступом к знаниям.

let f: Fixture;
let moduleId: string;

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const image = (id: string, fileId: string) => ({ type: 'image' as const, attrs: { id, fileId, alt: 'Окно склада' } });
const step = (id: string, text: string, extra: object[] = []) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text), ...extra] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('shots-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code in ('kb.allowed_domains', 'kb.current_product_version')`);
});
afterEach(() => setJobQueueForTests(null));

/** Снимок медиатеки в пространстве статьи с версией Smartup, проверенный антивирусом. */
async function media(articleId: string, productVersion: string | null): Promise<string> {
  return (
    await pools.root.query(
      `insert into hdk_media (media_id, space_id, storage_key, file_name, mime, size, scan_status, ocr_status, product_version, alt)
       select g.id, space_id, 'files/kb/media/' || g.id, 'shot.png', 'image/png', 10, 'clean', 'clean', $2, '{"ru": "Окно склада"}' from hdk_articles, (select uuidv7() as id) g
       where article_id = $1 returning media_id`,
      [articleId, productVersion],
    )
  ).rows[0].media_id as string;
}

const item = (review: { readiness: { extra?: { key: string; ok: boolean; blocking: boolean }[] } }) => review.readiness.extra?.find((e) => e.key === 'screenshots');

test('снимок старше текущей версии: предупреждение в готовности, публикация не закрыта; новый снимок снимает его', async () => {
  const author = staffCtx(f.l1);
  const created = await createDraftArticle(author, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток не списывается', audience: 'clients', moduleId, doc: { version: 1, blocks: [p('pwhat00001', 'Текст'), step('step000001', 'Откройте Склад')] } });
  const old = await media(created.articleId, '5.11');
  const fresh = await media(created.articleId, '5.12.3');
  const state = await solutionEditorState(author, { number: created.number });
  if (!state) throw new Error('нет статьи');
  const save = (fileId: string, revision: string, versionId: string) =>
    saveSolutionDraft(author, { number: created.number, locale: 'ru', versionId, revision, title: 'Остаток не списывается', doc: { version: 1, blocks: [p('pwhat00001', 'Текст'), step('step000001', 'Откройте Склад', [image('image00001', fileId)])] } });

  // Без настройки текущей версии напоминаний нет.
  const before = await save(old, state.current.revision, state.current.versionId);
  if (before.status !== 'saved') throw new Error('не сохранено');
  expect(item(before.review)).toEqual({ key: 'screenshots', ok: true, blocking: false });

  await saveCurrentProductVersion(staffCtx(f.adminStaff), { version: '5.12' });
  const stale = await save(old, before.revision, before.versionId);
  if (stale.status !== 'saved') throw new Error('не сохранено');
  expect(item(stale.review)).toEqual({ key: 'screenshots', ok: false, blocking: false });
  expect(stale.review.readiness.ready).toBe(true);
  const current = await save(fresh, stale.revision, stale.versionId);
  if (current.status !== 'saved') throw new Error('не сохранено');
  expect(item(current.review)).toEqual({ key: 'screenshots', ok: true, blocking: false });

  // Снимок без версии тоже старый; предупреждение не мешает публикации.
  const unknown = await media(created.articleId, null);
  const last = await save(unknown, current.revision, current.versionId);
  if (last.status !== 'saved') throw new Error('не сохранено');
  expect(item(last.review)).toEqual({ key: 'screenshots', ok: false, blocking: false });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: last.versionId, revision: last.revision, confirmFindings: true });
  expect(outcome.status).toBe('published');
});

test('текущую версию меняет только администратор со свежим входом, смена пишет settings.changed той же транзакцией', async () => {
  const admin = staffCtx(f.adminStaff);
  await expect(saveCurrentProductVersion(staffCtx(f.care), { version: '5.12' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(currentProductVersionSetting(staffCtx(f.care))).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveCurrentProductVersion({ ...admin, freshAuthAt: new Date(Date.now() - 3600_000) }, { version: '5.12' })).rejects.toMatchObject({ code: 'stale_session' });
  for (const bad of ['v5', '5', '5.12.3.1', '5.12-beta', 'x'.repeat(20)]) await expect(saveCurrentProductVersion(admin, { version: bad }), bad).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await saveCurrentProductVersion(admin, { version: '5.12' })).toEqual({ version: '5.12' });
  expect(await currentProductVersionSetting(admin)).toBe('5.12');
  const rows = (await pools.root.query(`select actor_id, diff from hdc_audit_log where action = 'settings.changed' and object_id = 'kb.current_product_version' order by created_on`)).rows;
  expect(rows).toEqual([expect.objectContaining({ actor_id: f.adminStaff.userId, diff: { code: 'kb.current_product_version', to: { version: '5.12' } } })]);
  // Пустое значение снимает настройку.
  expect(await saveCurrentProductVersion(admin, { version: '' })).toEqual({ version: null });
  expect(await currentProductVersionSetting(admin)).toBeNull();
});

test('функция базы отдаёт версию системе и сотруднику с доступом к знаниям, клиенту и посетителю пусто', async () => {
  await saveCurrentProductVersion(staffCtx(f.adminStaff), { version: '5.12' });
  const read = (actor: Actor) => asActor(pools.app, actor, (c) => c.query(`select app.kb_current_product_version() as v`)).then((r) => r.rows[0].v as string | null);
  expect(await read({ type: 'system', job: 'integration-test' })).toBe('5.12');
  expect(await read(f.l1.actor)).toBe('5.12');
  expect(await read(f.aUser.actor)).toBeNull();
  expect(await read({ type: 'public' })).toBeNull();
  // Значение неверного вида (запись в обход экрана) не отдаётся.
  await pools.root.query(`update hdc_settings set value = '{"version": "5.x"}' where code = 'kb.current_product_version'`);
  expect(await read({ type: 'system', job: 'integration-test' })).toBeNull();
});
