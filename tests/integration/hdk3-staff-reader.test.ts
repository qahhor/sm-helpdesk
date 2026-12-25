import { afterEach, beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { searchKb } from '@/modules/hdk/api/kb-search';
import { listKbArticlesPage } from '@/modules/hdk/api/kb-list';
import { archiveSolution } from '@/modules/hdk/api/publish';
import { clientReleases } from '@/modules/hdk/api/release-reader';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { logSearch, logSearchClick } from '@/modules/hdk/api/search-log';
import { hasPublishedRelease, staffKbArticle, staffKbArticleLinks, staffKbHome, staffKbRelease, staffKbReleases, staffKbSearch, staffKbSection, staffKbSpace } from '@/modules/hdk/api/staff-reader';
import { saveTag, setArticleTags } from '@/modules/hdk/api/tags';
import { articleByNumberTx, sectionByNumberTx } from '@/modules/hdk/core/reader';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Member, member } from './helpers/kb-flow';
import { article, docWith, type ReaderStaff, readerStaff, section, VISITOR } from './helpers/kb-reader';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План HDK3, часть Б: закрытая база для чтения сотрудником. Дерево, раздел, статья, поиск по тексту и релизы идут от
// актора сотрудника из hdk_published: что видно, решают уровень в базе и политики RLS. Регламент (внутренний вид)
// читает только сотрудник; клиенту, посетителю и сотруднику без уровня ничего нового не открывается.

let staff: ReaderStaff;
let f: Fixture;
let reader: Member;
let onlyClients: Member;
let noLevel: Member;
let w: { inner: { sectionId: string; number: number }; child: { sectionId: string; number: number }; rule: number; memo: number; loose: number; open: number; closedForClient: number };

const SYSTEM = { type: 'system', job: 'kb.index' } as const;
const index = (articleId: string) => runIndexJob(SYSTEM, { articleId });
const RU = { locale: 'ru' } as const;

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
  f = await seedTwoOrgs();
  reader = await member('product', 1);
  onlyClients = await member('product', 0, ['help', 'internal']);
  noLevel = await member('product', 0);
  const inner = await section(staff, 'internal', { ru: 'Первая линия', uz: 'Birinchi liniya' });
  const child = await section(staff, 'internal', { ru: 'Передача' }, inner.sectionId);
  const memo = await article(staff, { space: 'internal', title: 'Памятка по кассе', audience: 'internal', sectionId: child.sectionId, doc: docWith({ text: 'Сверьте кассовый журнал с инкассацией' }) });
  const rule = await article(staff, { space: 'internal', title: 'Регламент передачи', audience: 'internal', type: 'regulation', sectionId: child.sectionId, doc: docWith({ text: 'Передавайте обращение с запиской о проверенном', links: [memo.number] }) });
  const loose = await article(staff, { space: 'internal', title: 'График дежурств', audience: 'internal' });
  const open = await article(staff, { title: 'Как открыть отчёт' });
  const closedForClient = await article(staff, { space: 'clients', title: 'Сверка банка', audience: 'clients' });
  for (const d of [memo, rule, loose, open, closedForClient]) await index(d.articleId);
  w = { inner, child, rule: rule.number, memo: memo.number, loose: loose.number, open: open.number, closedForClient: closedForClient.number };
});
afterEach(() => setJobQueueForTests(null));

const refOf = async (number: number) => `${number}-${(await pools.root.query(`select slug from hdk_published where article_number = $1 and locale = 'ru'`, [number])).rows[0].slug}`;

test('дерево: базы с уровнем 1, вложенные разделы и число видимых статей; без уровня баз нет', async () => {
  const home = await staffKbHome(staffCtx(reader), RU);
  expect(home.spaces.map((space) => space.code).sort()).toEqual(['clients', 'help', 'internal']);
  const internal = home.spaces.find((space) => space.code === 'internal')!;
  expect(internal).toMatchObject({ articleCount: 3, canEdit: false });
  expect(internal.sections).toMatchObject([{ number: w.inner.number, name: 'Первая линия', articleCount: 2, children: [{ number: w.child.number, name: 'Передача', articleCount: 2, children: [] }] }]);
  // "Недавно изменено": свежие сверху, регламент среди них.
  expect(home.recent[0]?.title).toBe('Сверка банка');
  expect(home.recent.map((card) => card.title)).toContain('Регламент передачи');

  expect((await staffKbHome(staffCtx(staff.author), RU)).spaces.find((space) => space.code === 'internal')?.canEdit).toBe(true);
  expect((await staffKbHome(staffCtx(onlyClients), RU)).spaces.map((space) => space.code)).toEqual(['clients']);
  expect(await staffKbHome(staffCtx(noLevel), RU)).toEqual({ spaces: [], recent: [] });
});

test('база и раздел: статьи без раздела видны на странице базы, регламент в разделе; чужая база не существует', async () => {
  const space = await staffKbSpace(staffCtx(reader), { code: 'internal', ...RU });
  expect(space).toMatchObject({ code: 'internal', canEdit: false });
  expect(space!.articles.map((card) => card.title)).toEqual(['График дежурств']);
  expect(space!.sections.map((card) => card.name)).toEqual(['Первая линия']);
  expect(await staffKbSpace(staffCtx(onlyClients), { code: 'internal', ...RU })).toBeNull();
  expect(await staffKbSpace(staffCtx(reader), { code: 'net-takoy', ...RU })).toBeNull();

  const found = await staffKbSection(staffCtx(reader), { ref: String(w.child.number), ...RU });
  expect(found).toEqual({ kind: 'moved', to: `/ru/agent/kb/read/s/${w.child.number}-peredacha` });
  const page = await staffKbSection(staffCtx(reader), { ref: `${w.child.number}-peredacha`, ...RU });
  expect(page).toMatchObject({ kind: 'section', name: 'Передача', space: { code: 'internal' } });
  expect(page?.kind === 'section' && page.articles.map((card) => card.title)).toEqual(['Памятка по кассе', 'Регламент передачи']);
  expect(await staffKbSection(staffCtx(onlyClients), { ref: `${w.child.number}-peredacha`, ...RU })).toBeNull();
});

test('статья: текст опубликованной копии, соседи и ссылки; без уровня, черновик и архив отвечают "не найдено"', async () => {
  const rule = await staffKbArticle(staffCtx(reader), { ref: await refOf(w.rule), ...RU });
  expect(rule).toMatchObject({ kind: 'article', type: 'regulation', audience: 'internal', canEdit: false, prev: { title: 'Памятка по кассе' }, next: null });
  expect(JSON.stringify(rule?.kind === 'article' && rule.doc)).toContain('запиской о проверенном');
  expect((await staffKbArticleLinks(staffCtx(reader), { numbers: [w.memo, w.open], ...RU })).get(w.memo)).toEqual({ title: 'Памятка по кассе', href: `/ru/agent/kb/read/a/${await refOf(w.memo)}` });
  expect(await staffKbArticle(staffCtx(reader), { ref: String(w.rule), ...RU })).toMatchObject({ kind: 'moved' });
  expect(await staffKbArticle(staffCtx(staff.author), { ref: await refOf(w.rule), ...RU })).toMatchObject({ canEdit: true });
  for (const who of [onlyClients, noLevel]) expect(await staffKbArticle(staffCtx(who), { ref: await refOf(w.rule), ...RU })).toBeNull();

  const draft = await article(staff, { space: 'internal', title: 'Черновик памятки', audience: 'internal', publish: false });
  expect(await staffKbArticle(staffCtx(reader), { ref: String(draft.number), ...RU })).toBeNull();
  const ref = await refOf(w.memo);
  await archiveSolution(staffCtx(staff.care), { number: w.memo });
  expect(await staffKbArticle(staffCtx(reader), { ref, ...RU })).toBeNull();
});

test('регламент и внутренний раздел не открываются клиенту и посетителю', async () => {
  for (const actor of [f.aUser.actor, VISITOR]) {
    for (const number of [w.rule, w.memo, w.loose]) expect(await withActor(actor, (tx) => articleByNumberTx(tx, number, ['ru', 'uz', 'en']))).toBeNull();
    expect(await withActor(actor, (tx) => sectionByNumberTx(tx, w.child.number, 'ru'))).toBeNull();
  }
  await expect(staffKbHome(f.aUser as never, RU)).rejects.toMatchObject({ code: 'forbidden' });
});

test('поиск сотрудника находит по тексту внутренней статьи, клиент по тем же словам не находит', async () => {
  const found = await staffKbSearch(staffCtx(reader), { q: 'инкассацией кассовый журнал', ...RU });
  expect(found.status).toBe('found');
  expect(found.status === 'found' && found.items.map((item) => item.title)).toContain('Памятка по кассе');
  expect((await searchKb(f.aUser.actor, { text: 'инкассацией кассовый журнал', ...RU })).articles.map((a) => a.title)).not.toContain('Памятка по кассе');
  const closed = await staffKbSearch(staffCtx(onlyClients), { q: 'инкассацией кассовый журнал', ...RU });
  expect(closed.status === 'found' && closed.items.map((item) => item.title)).not.toContain('Памятка по кассе');
  expect(await staffKbSearch(staffCtx(reader), { q: 'и', ...RU })).toEqual({ status: 'short' });
  // Отбор по базе (план HDK3, Е2): своя база та же статья, другая база пусто, закрытая сотруднику пусто; в журнал не пишется.
  const logged = async () => (await pools.root.query(`select count(*)::int as n from hdk_search_log`)).rows[0].n as number;
  const before = await logged();
  const q = 'инкассацией кассовый журнал';
  expect(await staffKbSearch(staffCtx(reader), { q, space: 'internal', ...RU })).toMatchObject({ status: 'found', logId: null, items: [{ number: w.memo }] });
  for (const [who, space] of [[reader, 'help'], [onlyClients, 'internal'], [reader, 'nobase']] as const)
    expect(await staffKbSearch(staffCtx(who), { q, space, ...RU })).toEqual({ status: 'found', items: [], logId: null });
  expect(await logged()).toBe(before);
});

test('журнал поиска: вопрос сотрудника без имени, зона рабочего места, открытая внутренняя статья отмечается', async () => {
  const found = await staffKbSearch(staffCtx(reader), { q: 'порядок отпуска товара без накладной', ...RU });
  const logId = found.status === 'found' ? found.logId : null;
  expect(logId).toMatch(/^[0-9a-f-]{36}$/);
  const row = (await pools.root.query(`select * from hdk_search_log where log_id = $1`, [logId])).rows[0];
  expect(row).toMatchObject({ actor_kind: 'staff', zone: 'agent', query_clean: 'порядок отпуска товара без накладной', created_by: null });
  expect(JSON.stringify(row)).not.toContain(reader.userId);
  await logSearchClick({ logId, number: w.memo });
  expect((await pools.root.query(`select clicked_on from hdk_search_log where log_id = $1`, [logId])).rows[0].clicked_on).not.toBeNull();
  // Строка клиента по-прежнему не отмечает внутреннюю статью.
  const clientLog = await logSearch({ text: 'порядок отпуска товара', locale: 'ru', actorKind: 'client', zone: 'portal', resultsCount: 0 });
  await logSearchClick({ logId: clientLog, number: w.memo });
  expect((await pools.root.query(`select clicked_on from hdk_search_log where log_id = $1`, [clientLog])).rows[0].clicked_on).toBeNull();
});

test('релизы: сотрудник любой роли читает внутренний релиз, черновика не видит; клиенту внутренний не открыт', async () => {
  for (const [version, audience, status] of [['8.1', 'public', 'published'], ['8.2', 'internal', 'published'], ['8.3', 'internal', 'draft']] as const) {
    const id = (await pools.root.query('insert into hdk_releases (version, released_at, audience) values ($1, current_date, $2) returning release_id', [version, audience])).rows[0].release_id;
    await pools.root.query("insert into hdk_release_translations (release_id, locale, title, intro) values ($1, 'ru', $2, '')", [id, `Выпуск ${version}`]);
    if (version === '8.2') {
      const item = await pools.root.query("insert into hdk_release_items (release_id, kind, position, article_id) select $1, 'new', 0, article_id from hdk_articles where number = $2 returning item_id", [id, w.rule]);
      await pools.root.query("insert into hdk_release_item_translations (item_id, locale, text) values ($1, 'ru', 'Новый порядок передачи')", [item.rows[0].item_id]);
    }
    if (status === 'published') await pools.root.query("update hdk_releases set status = 'published' where release_id = $1", [id]);
  }
  expect(await hasPublishedRelease(staffCtx(reader))).toBe(true);
  expect((await staffKbReleases(staffCtx(reader), RU)).map((r) => r.version).sort()).toEqual(['8.1', '8.2']);
  const release = await staffKbRelease(staffCtx(reader), { version: '8.2', ...RU });
  expect(release?.items[0]).toMatchObject({ text: 'Новый порядок передачи', links: [{ kind: 'article', label: 'Регламент передачи', href: `/ru/agent/kb/read/a/${await refOf(w.rule)}` }] });
  expect(await staffKbRelease(staffCtx(reader), { version: '8.3', ...RU })).toBeNull();
  // Статья релиза в базе без уровня: пункт есть, ссылки нет.
  expect((await staffKbRelease(staffCtx(noLevel), { version: '8.2', ...RU }))?.items[0]?.links).toEqual([]);
  expect((await clientReleases(f.aUser, RU)).items.map((r) => r.version)).toEqual(['8.1']);
});

// Часть А (У1): отборы прежнего списка решений перешли в общий список статей.
test('общий список отбирает по тегу и модулю; незнакомый тег ничего не находит', async () => {
  const tag = await saveTag(staffCtx(staff.admin), { name: { ru: `Касса ${Date.now()}` } });
  await setArticleTags(staffCtx(staff.admin), { number: w.memo, tagIds: [tag.tagId] });
  const numbers = async (input: Record<string, unknown>) => (await listKbArticlesPage(staffCtx(staff.admin), input)).rows.map((row) => row.number).sort((a, b) => a - b);
  expect(await numbers({ tagId: tag.tagId })).toEqual([w.memo]);
  expect(await numbers({ moduleId: staff.moduleId })).toEqual([w.rule, w.memo, w.loose, w.open, w.closedForClient].sort((a, b) => a - b));
  expect(await numbers({ tagId: tag.tagId, spaceCode: 'help' })).toEqual([]);
  expect(await numbers({ tagId: '019ab8c0-0000-7000-8000-0000000000aa' })).toEqual([]);
});
