import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Locale } from '@/i18n/locales';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';
import { archiveSolution } from '@/modules/hdk/api/publish';
import { publishDue } from '@/modules/hdk/api/publish-jobs';
import { createBlock, publishBlock, saveBlockDraft } from '@/modules/hdk/api/reusable';
import { absoluteUrl, publicArticlePath, publicFeedPath, publicHomePath, publicPrintPath, publicSectionPath } from '@/modules/hdk/urls';
import { createStubPurger, MemoryJobQueue, setCdnPurgerForTests, setJobQueueForTests, type StubPurger } from '@/modules/hdc/testing';
import { runCdnPurgeJob } from '@/worker/cdn-jobs';
import { publicLocations, publicMarkdown } from '@/modules/hdk/api/public';
import { moveArticle } from '@/modules/hdk/api/spaces';
import { translate } from './helpers/kb-reader';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { approve, approveBlock, editPublished, member, publish, READY } from './helpers/kb-flow';
import { article, type ReaderStaff, readerStaff, section, slugOf } from './helpers/kb-reader';

// Веха K3, задача Г1 (ТЗ 18.10 "Кеш", K-T4; решение 11 плана K3; решение 0233): очередь сброса кеша пишет база, задача
// kb.cdn_purge отдаёт адреса CdnPurger. Здесь заглушка (решение владельца 0229, п. 4): сетевых запросов нет. Каждый путь
// кода, которым публичная страница меняется или пропадает, кладёт в очередь прежний и новый адрес.

const SYSTEM = { type: 'system', job: 'kb.cdn_purge' } as const;
const LOCALES: Locale[] = ['ru', 'uz', 'en'];
const MINUTE = 60_000;
const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
const base = () => process.env.HUB_URL!;
const full = (path: string) => absoluteUrl(base(), path);

let staff: ReaderStaff;
let purger: StubPurger;

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  purger = createStubPurger();
  setCdnPurgerForTests(purger);
  staff = await readerStaff();
});
afterEach(() => {
  setCdnPurgerForTests(null);
  setJobQueueForTests(null);
});

/** Очередь пуста: всё, что положили подготовка и прежние шаги, отработано. */
async function settle(): Promise<void> {
  await runCdnPurgeJob(SYSTEM);
  purger.calls.length = 0;
}

/** Адреса, которые задача отдала CdnPurger после изменения. */
async function purged(): Promise<Set<string>> {
  await runCdnPurgeJob(SYSTEM);
  return new Set(purger.calls.flat());
}

const articleUrls = (number: number, slug: string) => LOCALES.flatMap((l) => [full(publicArticlePath(l, number, slug)), full(publicPrintPath(l, number, slug))]);
const pending = () => pools.root.query(`select kind, article_number::int as article_number, slug from hdk_cdn_purges where done_on is null and failed_on is null`).then((r) => r.rows);

test('publishing a translation invalidates the original canonical page containing hreflang', async () => {
  const item = await article(staff, { title: 'Оригинальная инструкция' });
  const original = (await publicLocations({ kind: 'article', number: item.number }))[0]!;
  await settle();
  await translate(staff, item, 'en', 'New guide');
  expect(await purged()).toContain(full(original.path));
  expect(await publicLocations({ kind: 'article', number: item.number })).toHaveLength(2);
});

test('only publication of a public release queues its list, version and RSS in three languages', async () => {
  await settle();
  await pools.root.query(`insert into hdk_releases(version,released_at,audience)
    values ('4.12.1',current_date,'public'),('4.12.2',current_date,'clients'),('4.12.3',current_date,'internal')`);
  await pools.root.query("update hdk_releases set status='published' where audience <> 'public'");
  expect(await pending()).toEqual([]);
  const db = await pools.root.connect();
  try {
    await db.query('begin');
    await db.query("update hdk_releases set status='published' where version='4.12.1'");
    expect((await db.query("select kind from hdk_cdn_purges where release_version='4.12.1'")).rows).toEqual([{ kind: 'release' }]);
  } finally {
    await db.query('rollback');
    db.release();
  }
  expect(await pending()).toEqual([]);
  await pools.root.query("update hdk_releases set status='published' where version='4.12.1'");
  await pools.root.query("update hdk_releases set status='published' where version='4.12.1'");
  expect(await pending()).toHaveLength(1);
  expect(await purged()).toEqual(new Set(LOCALES.flatMap((l) => [
    full(`/${l}/releases`), full(`/${l}/releases/4.12.1`), full(`/${l}/releases/feed.xml`),
  ])));
});

test('removing a linked public article clears the version page that included its title', async () => {
  const a = await article(staff, { title: 'Инструкция к выпуску' });
  const { rows: [release] } = await pools.root.query("insert into hdk_releases(version,released_at,audience) values ('5.2',current_date,'public') returning release_id");
  await pools.root.query("insert into hdk_release_items(release_id,kind,position,article_id) values ($1,'new',0,$2)", [release.release_id, a.articleId]);
  await pools.root.query("update hdk_releases set status='published' where version='5.2'");
  await settle();
  await archiveSolution(staffCtx(staff.care), { number: a.number });
  const urls = await purged();
  for (const locale of LOCALES) expect(urls).toContain(full(`/${locale}/releases/5.2`));
});

test('publication, urgent edit, scheduled publication, archive, narrowing the audience, move to another space, reusable block republication and section rename each queue the old and the new address', async () => {
  const s = await section(staff, 'help', { ru: 'Склад', uz: 'Ombor' });
  const expectAll = (got: Set<string>, urls: string[], label: string) => {
    for (const url of urls) expect(got.has(url), `${label}: ${url}`).toBe(true);
  };

  // Публикация: адрес новой копии, раздел, главная и лента на всех языках.
  const d = await article(staff, { title: 'Как открыть отчёт', sectionId: s.sectionId });
  const first = (await slugOf(d.articleId))!;
  const published = await purged();
  expectAll(published, articleUrls(d.number, first), 'публикация');
  expectAll(published, LOCALES.flatMap((l) => [full(publicHomePath(l)), full(publicFeedPath(l))]), 'публикация: главная и лента');
  expectAll(published, LOCALES.flatMap((l) => [full(publicSectionPath(l, s.number, 'sklad')), full(publicSectionPath(l, s.number, 'ombor'))]), 'публикация: раздел');

  // Новая версия с другим заголовком, срочной правкой: прежний и новый адрес.
  const editor = await member('agent_l2', 4, ['help']);
  const v2 = await editPublished(editor, d, 'Отчёт по складу');
  expect(await publish(editor, d, v2, { urgent: true, followUpReviewerId: (await member('agent_l1', 3, ['help'])).userId })).toMatchObject({ status: 'published' });
  const second = (await slugOf(d.articleId))!;
  expect(second).not.toBe(first);
  const revisedMarkdown = await publicMarkdown(d.number + '-' + second, 'ru', { machine: '', outdated: '', original: () => '' });
  expect(revisedMarkdown.status).toBe(200);
  expect(await revisedMarkdown.text()).toContain('Отчёт по складу');
  expect((await publicLocations({ kind: 'article', number: d.number }))[0]?.path).toBe(publicArticlePath('ru', d.number, second));
  expectAll(await purged(), [...articleUrls(d.number, first), ...articleUrls(d.number, second)], 'срочная правка');

  // Публикация по дате: задача kb.publish_due от системы.
  purger.calls.length = 0;
  const v3 = await editPublished(staff.author, d, 'Отчёт по складу за день');
  await approve(staff.author, d, v3, { first: staff.tech, final: staff.care });
  expect(await publish(staff.care, d, v3, { mode: 'schedule', scheduledAt: later(30).toISOString() })).toMatchObject({ status: 'scheduled' });
  expect(await pending()).toEqual([]);
  expect(await publishDue({ type: 'system', job: 'kb.publish_due' }, later(31))).toEqual({ published: 1, stale: 0 });
  const third = (await slugOf(d.articleId))!;
  expectAll(await purged(), [...articleUrls(d.number, second), ...articleUrls(d.number, third)], 'публикация по дате');

  // Сужение аудитории до клиентов: публичный адрес пропал, он в очереди.
  await saveSolutionMeta(staffCtx(staff.care), { number: d.number, moduleId: staff.moduleId, audience: 'clients' });
  expect((await pools.root.query(`select audience from hdk_published where article_id = $1`, [d.articleId])).rows).toEqual([{ audience: 'clients' }]);
  expectAll(await purged(), articleUrls(d.number, third), 'сужение аудитории');

  // Перенос в другое пространство ("Для клиентов"): адрес и раздел прежнего места.
  const moved = await article(staff, { title: 'Перенос кассы', sectionId: s.sectionId });
  const movedSlug = (await slugOf(moved.articleId))!;
  await settle();
  await saveSolutionMeta(staffCtx(await member('agent_l2', 5)), { number: moved.number, moduleId: staff.moduleId, audience: 'clients', spaceCode: 'clients', sectionId: null });
  const afterMove = await purged();
  expectAll(afterMove, articleUrls(moved.number, movedSlug), 'перенос');
  expectAll(afterMove, LOCALES.map((l) => full(publicSectionPath(l, s.number, 'sklad'))), 'перенос: прежний раздел');

  // Архив сразу: адрес архивной копии.
  const archived = await article(staff, { title: 'Старая касса', sectionId: s.sectionId });
  const archivedSlug = (await slugOf(archived.articleId))!;
  await settle();
  await archiveSolution(staffCtx(staff.care), { number: archived.number });
  expect((await pools.root.query(`select 1 from hdk_published where article_id = $1`, [archived.articleId])).rows).toEqual([]);
  expectAll(await purged(), articleUrls(archived.number, archivedSlug), 'архив');

  // Пересборка повторного блока: адрес статьи с блоком.
  const author = await member('agent_l1');
  const blockPublisher = await member('care');
  const { blockId } = await createBlock(staffCtx(author), { spaceCode: 'help', name: 'Блок кассы', audience: 'clients', locale: 'ru' });
  await pools.root.query(`update hdk_reusable_blocks set audience = 'public' where block_id = $1`, [blockId]);
  const blockDoc = (text: string) => ({ version: 1 as const, blocks: [{ type: 'paragraph' as const, attrs: { id: 'blockpara01' }, content: [{ type: 'text' as const, text }] }] });
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу') });
  const withBlock = await createDraftArticle(staffCtx(author), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Касса с блоком',
    audience: 'clients',
    moduleId: staff.moduleId,
    spaceCode: 'help',
    doc: { version: 1 as const, blocks: [...READY.blocks, { type: 'reusableBlock' as const, attrs: { id: 'reuse00001', blockId } }] },
  });
  await approveBlock(blockId, author, await member('agent_l2', 3, ['help']), blockPublisher);
  await publishBlock(staffCtx(blockPublisher), { blockId, locale: 'ru' });
  await approve(author, withBlock, withBlock.versionId, { first: await member('agent_l1', 3, ['help']), final: blockPublisher });
  expect(await publish(blockPublisher, withBlock, withBlock.versionId, { makePublic: true })).toMatchObject({ status: 'published' });
  const blockSlug = (await slugOf(withBlock.articleId))!;
  await settle();
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });
  await approveBlock(blockId, author, await member('agent_l2', 3, ['help']), blockPublisher);
  expect(await publishBlock(staffCtx(blockPublisher), { blockId, locale: 'ru' })).toMatchObject({ copies: 1 });
  expectAll(await purged(), articleUrls(withBlock.number, blockSlug), 'пересборка блока');

  // Смена названия раздела: прежний и новый адрес раздела, статьи раздела (хлебные крошки), главная.
  const inSection = await article(staff, { title: 'Остатки склада', sectionId: s.sectionId });
  const inSectionSlug = (await slugOf(inSection.articleId))!;
  await settle();
  await section(staff, 'help', { ru: 'Склад и остатки', uz: 'Ombor' }, null, s.sectionId);
  const renamed = await purged();
  expectAll(renamed, LOCALES.flatMap((l) => [full(publicSectionPath(l, s.number, 'sklad')), full(publicSectionPath(l, s.number, 'sklad-i-ostatki'))]), 'название раздела');
  expectAll(renamed, [...articleUrls(inSection.number, inSectionSlug), ...LOCALES.map((l) => full(publicHomePath(l)))], 'название раздела: статьи и главная');
});

test('client and internal copies queue nothing', async () => {
  await settle();
  const clients = await article(staff, { title: 'Для клиентов', space: 'clients', audience: 'clients' });
  const internal = await article(staff, { title: 'Внутренняя', space: 'internal', audience: 'internal' });
  // Правка и архив клиентской статьи тоже ничего не кладут.
  await archiveSolution(staffCtx(staff.publisher), { number: clients.number });
  const rows = await pools.root.query(`select kind, article_number, section_number from hdk_cdn_purges where done_on is null`);
  expect(rows.rows).toEqual([]);
  await runCdnPurgeJob(SYSTEM);
  expect(purger.calls).toEqual([]);
  expect(internal.number).toBeGreaterThan(0);
});

test('failed purge is retried and gives up after 5 attempts with an ops alert', async () => {
  const d = await article(staff, { title: 'Повтор сброса' });
  const slug = (await slugOf(d.articleId))!;
  const ids = (await pools.root.query(`select purge_id from hdk_cdn_purges where done_on is null`)).rows.map((r) => r.purge_id as string);
  expect(ids.length).toBeGreaterThan(0);
  purger.failWith({ retryable: true, reason: 'http_503' });
  const state = () => pools.root.query(`select attempts, done_on is not null as done, failed_on is not null as failed from hdk_cdn_purges where purge_id = any($1::uuid[])`, [ids]).then((r) => r.rows);
  for (let attempt = 1; attempt <= 4; attempt++) {
    expect(await runCdnPurgeJob(SYSTEM)).toMatchObject({ failed: ids.length, gaveUp: 0 });
    for (const row of await state()) expect(row).toEqual({ attempts: attempt, done: false, failed: false });
  }
  // Публикация не откатилась: копия на месте.
  expect(await slugOf(d.articleId)).toBe(slug);
  expect((await pools.root.query(`select 1 from hdc_ops_alerts where code = 'cdn_purge_failed'`)).rows).toEqual([]);
  expect(await runCdnPurgeJob(SYSTEM)).toMatchObject({ gaveUp: ids.length });
  for (const row of await state()) expect(row).toEqual({ attempts: 5, done: false, failed: true });
  expect((await pools.root.query(`select 1 from hdc_ops_alerts where code = 'cdn_purge_failed'`)).rows).toHaveLength(1);
  // Брошенные строки больше не берутся; следующее изменение ложится новой строкой и сбрасывается.
  purger.failWith(null);
  purger.calls.length = 0;
  expect(await runCdnPurgeJob(SYSTEM)).toMatchObject({ purged: 0 });
  expect(purger.calls).toEqual([]);
  await archiveSolution(staffCtx(staff.care), { number: d.number });
  expect(await purged()).toContain(full(publicArticlePath('ru', d.number, slug)));

  // Отказ без повтора (неверный токен, 403): строка брошена сразу, сигнал тот же.
  const other = await article(staff, { title: 'Отказ сброса' });
  purger.failWith({ retryable: false, reason: 'http_403' });
  const result = await runCdnPurgeJob(SYSTEM);
  expect(result.gaveUp).toBeGreaterThan(0);
  expect((await pools.root.query(`select count(*)::int as n from hdk_cdn_purges where article_number = $1 and failed_on is null and done_on is null`, [other.number])).rows[0].n).toBe(0);
});

test('queue row is written in the transaction of the change', async () => {
  const d = await article(staff, { title: 'Транзакция сброса' });
  await settle();
  // Изменение копии и строка очереди в одной транзакции: внутри неё строка видна, после отката её нет.
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query(`update hdk_published set is_outdated = true where article_id = $1`, [d.articleId]);
    const inside = await client.query(`select kind, article_number::int as article_number from hdk_cdn_purges where done_on is null and article_number = $1`, [d.number]);
    expect(inside.rows).toEqual([{ kind: 'article', article_number: d.number }]);
    await client.query('rollback');
  } finally {
    client.release();
  }
  expect(await pending()).toEqual([]);
  // Посетитель, клиент и сотрудник очереди не видят и не пишут: строка ложится только триггером.
  await pools.root.query(`update hdk_published set is_outdated = true where article_id = $1`, [d.articleId]);
  for (const actor of [{ type: 'public' } as const, staff.admin.actor])
    expect(await asActor(pools.app, actor, (c) => c.query(`select 1 from hdk_cdn_purges`)).then((r) => r.rows)).toEqual([]);
  await expect(asActor(pools.app, SYSTEM, (c) => c.query(`insert into hdk_cdn_purges (kind) values ('home')`))).rejects.toThrow(/permission denied/);
  await expect(asActor(pools.app, { type: 'system', job: 'x' }, (c) => c.query(`select app.kb_cdn_queue_home()`))).rejects.toThrow(/permission denied/);
});

test('editing a section of a client space queues nothing, a draft queues nothing', async () => {
  await settle();
  const s = await section(staff, 'clients', { ru: 'Касса' });
  await section(staff, 'clients', { ru: 'Касса и смена' }, null, s.sectionId);
  await article(staff, { title: 'Черновик', publish: false });
  expect(await pools.root.query(`select kind from hdk_cdn_purges where done_on is null`).then((r) => r.rows)).toEqual([]);
});

// KB-33 (решение 0315): перестановка статей публичного раздела меняет страницу раздела и копии сдвинутых статей
// (блок "Ещё в разделе"). В очередь идут раздел и обе сдвинутые статьи; несдвинутая статья не трогается.
test('reordering articles of a public section queues the section and both moved articles, a client section queues nothing', async () => {
  const s = await section(staff, 'help', { ru: 'Порядок статей' });
  const first = await article(staff, { title: 'Первая статья', sectionId: s.sectionId });
  const second = await article(staff, { title: 'Вторая статья', sectionId: s.sectionId });
  const third = await article(staff, { title: 'Третья статья', sectionId: s.sectionId });
  const sectionSlug = (await pools.root.query(`select slug from hdk_section_translations where section_id = $1 and locale = 'ru'`, [s.sectionId])).rows[0].slug as string;
  await settle();
  await moveArticle(staffCtx(staff.admin), { number: third.number, direction: 'up' });
  const urls = await purged();
  for (const locale of LOCALES) expect(urls, locale).toContain(full(publicSectionPath(locale, s.number, sectionSlug)));
  for (const url of [...articleUrls(second.number, (await slugOf(second.articleId))!), ...articleUrls(third.number, (await slugOf(third.articleId))!)]) expect(urls, url).toContain(url);
  for (const url of articleUrls(first.number, (await slugOf(first.articleId))!)) expect(urls.has(url), url).toBe(false);

  const counter = await section(staff, 'clients', { ru: 'Касса' });
  await article(staff, { title: 'Касса один', space: 'clients', audience: 'clients', sectionId: counter.sectionId });
  const last = await article(staff, { title: 'Касса два', space: 'clients', audience: 'clients', sectionId: counter.sectionId });
  await settle();
  await moveArticle(staffCtx(staff.admin), { number: last.number, direction: 'up' });
  expect(await pending()).toEqual([]);
});
