import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { addComment, pendingCommentsPage } from '@/modules/hdk/api/comments';
import { COMMENTS_PAGE_LIMIT, KB_LIST_LIMIT } from '@/modules/hdk/api/constants';
import { mediaPage } from '@/modules/hdk/api/media';
import { blocksPage, createBlock } from '@/modules/hdk/api/reusable';
import { moveArticle, moveSection } from '@/modules/hdk/api/spaces';
import { translationWorkPage } from '@/modules/hdk/api/translation-lists';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { rootWithoutTriggers } from './helpers/agent';
import { audit, draft, member, publish } from './helpers/kb-flow';
import { article, readerStaff, section } from './helpers/kb-reader';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План HDK3, Ж3 (HDK2, У15 и У21): блоки, медиатека, комментарии и переводы листаются по курсору, строки не теряются и не
// повторяются даже при одном времени у всех строк; статья и раздел встают сразу на указанное место.

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
});
afterEach(() => setJobQueueForTests(null));

type Page<T> = { rows: T[]; next: string | null };
/** Все страницы подряд: ключи строк и размеры страниц. */
async function walk<T>(load: (after?: string) => Promise<Page<T>>, key: (row: T) => string) {
  const keys: string[] = [];
  const sizes: number[] = [];
  let after: string | undefined;
  do {
    const page = await load(after);
    sizes.push(page.rows.length);
    keys.push(...page.rows.map(key));
    after = page.next ?? undefined;
  } while (after && sizes.length < 10);
  expect(new Set(keys).size).toBe(keys.length);
  return { keys, sizes };
}

test('блоки: 205 строк с одним временем изменения на двух страницах, поиск действует на каждой', async () => {
  const staff = staffCtx(f.l1);
  await pools.root.query(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale)
    select space_id, case when n <= 203 then 'Проводка ' else 'Касса ' end || n, 'clients', 'ru' from hdk_spaces cross join generate_series(1, 205) n where code = 'clients'`);
  const all = await walk((after) => blocksPage(staff, { after }), (row) => row.blockId);
  expect(all.sizes).toEqual([200, 5]);
  expect((await walk((after) => blocksPage(staff, { q: 'Проводка', after }), (row) => row.blockId)).sizes).toEqual([200, 3]);
  // Ровно страница: следующей нет.
  await pools.root.query(`delete from hdk_reusable_blocks where name like 'Касса%' or name in ('Проводка 1', 'Проводка 2', 'Проводка 3')`);
  expect((await blocksPage(staff)).next).toBeNull();
});

test('медиатека: порядок "новые сверху", при равном времени по идентификатору', async () => {
  const staff = staffCtx(f.l1);
  await pools.root.query(`with ids as materialized (select uuidv7() id, n from generate_series(1, 205) n)
    insert into hdk_media (media_id, space_id, storage_key, file_name, mime, size, scan_status, created_on)
    select id, s.space_id, 'files/kb/media/' || id, 'image' || n || '.png', 'image/png', 10, 'clean', case when n = 205 then now() else now() - interval '1 hour' end
    from ids cross join hdk_spaces s where s.code = 'clients'`);
  const all = await walk((after) => mediaPage(staff, { spaceCode: 'clients', after }), (row) => row.mediaId);
  expect(all.sizes).toEqual([200, 5]);
  const order = await pools.root.query(`select media_id from hdk_media where file_name like 'image%' order by created_on desc, media_id`);
  expect(all.keys).toEqual(order.rows.map((row) => row.media_id));
});

test('комментарии: старые первыми, вторая страница начинается после сотого', async () => {
  const author = await member('agent_l1');
  const publisher = await member('agent_l2');
  const moderator = await member('care', 3);
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('lp-cm', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`delete from hdc_rate_limits`);
  const d = await draft(author, moduleId, 'clients', 'Остаток не списывается');
  await publish(publisher, d, d.versionId);
  const { commentId } = await addComment(await clientCtx(f.aUser), { number: d.number, locale: 'ru', body: 'Первый' });
  await pools.root.query(
    `insert into hdk_comments (org_id, article_id, author_id, article_number, locale, author_name, body, created_on)
     select org_id, article_id, author_id, article_number, locale, author_name, 'Вопрос ' || n, created_on + interval '1 minute' from hdk_comments cross join generate_series(1, 104) n where comment_id = $1`,
    [commentId],
  );
  const all = await walk((after) => pendingCommentsPage(staffCtx(moderator), { after }), (row) => row.commentId);
  expect(all.sizes).toEqual([COMMENTS_PAGE_LIMIT, 5]);
  expect(all.keys[0]).toBe(commentId);
  // Без уровня 3 очередь пуста и по курсору.
  expect(await pendingCommentsPage(staffCtx(author), { after: (await pendingCommentsPage(staffCtx(moderator))).next! })).toEqual({ rows: [], next: null });
});

test('переводы: строка это статья и язык, граница страницы между языками одной статьи', async () => {
  const staff = await readerStaff();
  const one = await article(staff, { title: 'Касса', space: 'clients', audience: 'clients' });
  // Копии опубликованной статьи: 101 статья по два языка без перевода, время изменения одно.
  await rootWithoutTriggers(`with ids as materialized (select uuidv7() as article_id, uuidv7() as version_id from generate_series(1, 100)),
    a as (insert into hdk_articles (article_id, original_locale, audience, space_id) select i.article_id, x.original_locale, x.audience, x.space_id from hdk_articles x cross join ids i where x.article_id = '${one.articleId}'),
    v as (insert into hdk_article_versions (version_id, article_id, locale, number, state, title, doc, modified_on)
          select i.version_id, i.article_id, x.locale, 1, x.state, x.title, x.doc, x.modified_on from hdk_article_versions x cross join ids i where x.article_id = '${one.articleId}' and x.state = 'published')
    insert into hdk_article_translations (article_id, locale, status, published_version_id) select i.article_id, x.locale, x.status, i.version_id from hdk_article_translations x cross join ids i where x.article_id = '${one.articleId}'`);
  const all = await walk((after) => translationWorkPage(staffCtx(staff.admin), { kind: 'missing', spaceCode: 'clients', after }), (row) => `${row.number}:${row.locale}`);
  expect(all.sizes).toEqual([KB_LIST_LIMIT, 2]);
});

test('чужой курсор отклоняется, а не показывает первую страницу', async () => {
  const staff = staffCtx(f.l1);
  for (const after of ['мусор', '1.2.3', `12.${'a'.repeat(36)}`, "1.' or 1=1"]) {
    await expect(blocksPage(staff, { after }), after).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(mediaPage(staff, { after }), after).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(pendingCommentsPage(staff, { after }), after).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(translationWorkPage(staff, { kind: 'missing', after }), after).rejects.toMatchObject({ code: 'invalid_input' });
  }
  await expect(createBlock(staff, { spaceCode: 'clients', name: 'Живой', audience: 'clients', locale: 'ru' })).resolves.toBeTruthy();
});

test('У21: статья и раздел встают на указанное место, в журнале прежнее действие с местом', async () => {
  const staff = await readerStaff();
  const manager = staffCtx(staff.admin);
  const s = await section(staff, 'clients', { ru: 'Касса' });
  const made: Awaited<ReturnType<typeof article>>[] = [];
  for (const title of ['А', 'Б', 'В', 'Г']) made.push(await article(staff, { title, space: 'clients', audience: 'clients', sectionId: s.sectionId }));
  const order = () => pools.root.query(`select number::int as n from hdk_articles where section_id = $1 order by section_position`, [s.sectionId]).then((r) => r.rows.map((row) => made.findIndex((item) => item.number === row.n)));
  await moveArticle(manager, { number: made[3]!.number, position: 1, locale: 'ru' });
  expect(await order()).toEqual([3, 0, 1, 2]);
  await moveArticle(manager, { number: made[3]!.number, position: 3, locale: 'ru' });
  expect(await order()).toEqual([0, 1, 3, 2]);
  // Место за концом значит последнее; то же место ничего не меняет и в журнал не пишется.
  await moveArticle(manager, { number: made[0]!.number, position: 999, locale: 'ru' });
  await moveArticle(manager, { number: made[0]!.number, position: 4, locale: 'ru' });
  expect(await order()).toEqual([1, 3, 2, 0]);
  expect((await audit('kb.article_moved')).filter((row) => row.object_id === made[0]!.articleId).map((row) => row.diff)).toEqual([{ number: made[0]!.number, sectionId: s.sectionId, position: 4 }]);
  for (const position of [0, -1, 1.5]) await expect(moveArticle(manager, { number: made[0]!.number, position, locale: 'ru' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(moveArticle(staffCtx(f.l1), { number: made[0]!.number, position: 1, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });

  const second = await section(staff, 'clients', { ru: 'Склад' });
  const third = await section(staff, 'clients', { ru: 'Отчёты' });
  await moveSection(manager, { sectionId: third.sectionId, position: 1 });
  const sections = await pools.root.query(`select section_id from hdk_sections where section_id = any($1) order by position`, [[s.sectionId, second.sectionId, third.sectionId]]);
  expect(sections.rows.map((row) => row.section_id)).toEqual([third.sectionId, s.sectionId, second.sectionId]);
});
