import { beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle, readPublishedSolution } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { archiveBlock, blockDetail, createBlock, listBlocks, publishBlock, saveBlockDraft, saveBlockMeta } from '@/modules/hdk/api/reusable';
import { seedAgentToken } from './helpers/agent';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { captureQueries } from './helpers/bulk';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K1, задача 6 (KB-27, KB-66, K-T3; ТЗ 18.8, строки 4365 и 4387; решение 0206): повторно используемые блоки.
// Блок правится в одном месте, имеет версии по языкам и публикуется с проверкой уровня 4 во всех пространствах, где
// он использован; публикация пересобирает копии всех статей с ним одной транзакцией. База не даёт вставить блок шире
// его аудитории, расширить статью с узким блоком и сузить используемый блок. Клиент получает только подставленный
// текст опубликованной версии, без идентификатора блока и без черновика.

let f: Fixture;
let jobs: MemoryJobQueue;
let moduleId: string;
let serial = 0;
const newId = () => `rb${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });
const node = (blockId: string) => ({ type: 'reusableBlock' as const, attrs: { id: newId(), blockId } });
const blockDoc = (text: string) => ({ version: 1 as const, blocks: [{ type: 'callout' as const, attrs: { id: 'calloutkassa', tone: 'warning' as const }, content: [p(text)] }] });
const articleDoc = (blockId: string) => ({ version: 1 as const, blocks: [p('Касса не печатает чек после обновления'), node(blockId), step('Откройте раздел Касса')] });
const PUBLIC = { type: 'public' } as const;
const rows = (actor: Actor, query: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(query, params)).then((r) => r.rows);
const audit = (action: string) => pools.root.query(`select object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);
const copyDoc = (articleId: string) => pools.root.query(`select doc, body_text, reusable_block_ids from hdk_published where article_id = $1 and locale = 'ru'`, [articleId]).then((r) => r.rows[0]);

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Касса"}') returning module_id`, [`rb-${Date.now()}-${Math.random()}`])).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});

const l2 = () => staffWithRole('agent_l2').then(staffCtx);

test('p083. Вставка блока находит допустимый по аудитории блок за первыми 200, без архивных и внутренних', async () => {
  const staff = staffCtx(f.l1);
  const { blockId } = await createBlock(staff, { spaceCode: 'clients', name: 'Расчёты', audience: 'clients', locale: 'ru' });
  await createBlock(staff, { spaceCode: 'clients', name: 'Расчёты внутри', audience: 'internal', locale: 'ru' });
  const archive = await createBlock(staff, { spaceCode: 'clients', name: 'Расчёты архив', audience: 'clients', locale: 'ru' });
  await archiveBlock(await l2(), { blockId: archive.blockId });
  await pools.root.query(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale)
    select space_id, 'Проводка ' || n, 'clients', 'ru' from hdk_spaces cross join generate_series(1, 200) n where code = 'clients'`);
  const choices = await listBlocks(staff, { q: 'Расчёты', forAudience: 'clients' });
  expect(choices.map(row => row.blockId)).toEqual([blockId]);
});

test('p091. Ищет блок после первых 200 по названию и подписям, исключает текст версии', async () => {
  const staff = staffCtx(f.l1);
  const { blockId } = await createBlock(staff, { spaceCode: 'clients', name: 'Кассовый ордер', audience: 'clients', locale: 'ru' });
  await saveBlockDraft(staff, { blockId, locale: 'ru', doc: blockDoc('Секретная оговорка') });
  await pools.root.query(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale)
    select space_id, 'Проводка ' || n, 'clients', 'ru' from hdk_spaces cross join generate_series(1, 200) n where code = 'clients'`);
  const first = await listBlocks(staff);
  expect(first).toHaveLength(200);
  expect(first.map(row => row.blockId)).not.toContain(blockId);
  const labels = { spaceNames: new Map([['clients', 'Покупатели']]), audiences: new Map([['clients', 'Клиентам']]) };
  const search = (q: string) => listBlocks(staff, { q }, labels).then(rows => rows.map(row => row.blockId));
  expect(await search('ордер Покупатели Клиентам')).toEqual([blockId]);
  expect(await search('ордер clients')).toEqual([blockId]);
  expect(await search('Секретная оговорка')).toEqual([]);
});

/** Блок пространства "Для клиентов" с опубликованной русской версией (или только черновиком). */
async function block(text: string, opts: { audience?: 'clients' | 'internal'; spaceCode?: string; publish?: boolean } = {}) {
  const { blockId } = await createBlock(staffCtx(f.l1), { spaceCode: opts.spaceCode ?? 'clients', name: `Блок ${text}`, audience: opts.audience ?? 'clients', locale: 'ru' });
  await saveBlockDraft(staffCtx(f.l1), { blockId, locale: 'ru', doc: blockDoc(text) });
  if (opts.publish !== false) expect(await publishBlock(await l2(), { blockId, locale: 'ru' })).toMatchObject({ versionNumber: 1 });
  return blockId;
}

async function article(blockId: string, opts: { audience?: 'clients' | 'internal'; spaceCode?: string } = {}) {
  return createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: `Чек не печатается, касса ${'АБВГДЕЖЗИК'[serial % 10]}`, audience: opts.audience ?? 'clients', moduleId, doc: articleDoc(blockId), ...(opts.spaceCode ? { spaceCode: opts.spaceCode } : {}) });
}

async function publish(number: number, ctx?: Awaited<ReturnType<typeof l2>>) {
  const state = await solutionEditorState(staffCtx(f.l1), { number });
  return publishSolution(ctx ?? (await l2()), { number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
}

test('a block inserted into two articles is edited once and both copies change after its publication', async () => {
  const blockId = await block('Перезапустите кассу');
  const a = await article(blockId);
  const b = await article(blockId);
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
  expect(await publish(b.number)).toMatchObject({ status: 'published' });
  for (const id of [a.articleId, b.articleId]) {
    const copy = await copyDoc(id);
    expect(JSON.stringify(copy.doc)).toContain('Перезапустите кассу');
    expect(copy.body_text).toContain('Перезапустите кассу');
    expect(copy.reusable_block_ids).toEqual([blockId]);
  }
  // Новый черновик блока читатели не видят; публикация блока меняет обе копии и ставит задачи индекса.
  await saveBlockDraft(staffCtx(f.l1), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });
  expect(JSON.stringify((await copyDoc(a.articleId)).doc)).not.toContain('и обмен');
  jobs.sent.length = 0;
  expect(await publishBlock(await l2(), { blockId, locale: 'ru' })).toEqual({ versionNumber: 2, copies: 2 });
  for (const id of [a.articleId, b.articleId]) expect((await copyDoc(id)).body_text).toContain('Перезапустите кассу и обмен');
  expect(jobs.sent.filter((job) => job.name === 'kb.index').map((job) => (job.data as { articleId: string }).articleId).sort()).toEqual([a.articleId, b.articleId].sort());
  expect((await audit('kb.reusable_published')).map((r) => r.diff)).toEqual([
    { locale: 'ru', version: 1, copies: 0 },
    { locale: 'ru', version: 2, copies: 2 },
  ]);
  const detail = await blockDetail(staffCtx(f.l1), { blockId });
  expect(detail).toMatchObject({ usages: 2, languages: { ru: { draft: false, published: true } } });
  expect(detail!.versions.map((v) => [v.number, v.state])).toEqual([
    [2, 'published'],
    [1, 'superseded'],
  ]);
  expect((await listBlocks(staffCtx(f.l1))).map((row) => [row.blockId, row.usages])).toEqual([[blockId, 2]]);
});

test('block draft is not visible to clients until the block is published', async () => {
  const blockId = await block('Сначала закройте смену', { publish: false });
  // Статья с неопубликованным блоком не публикуется: пункт готовности.
  const a = await article(blockId);
  expect(await publish(a.number)).toMatchObject({ status: 'not_ready', readiness: { ready: false, items: { reusable: false } } });
  expect(await readPublishedSolution(await clientCtx(f.aUser), { number: a.number, locale: 'ru' })).toBeNull();
  expect(await publishBlock(await l2(), { blockId, locale: 'ru' })).toEqual({ versionNumber: 1, copies: 0 });
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
  await saveBlockDraft(staffCtx(f.l1), { blockId, locale: 'ru', doc: blockDoc('Черновик: смену закрывает старший кассир') });
  const read = await readPublishedSolution(await clientCtx(f.aUser), { number: a.number, locale: 'ru' });
  expect(JSON.stringify(read!.doc)).toContain('Сначала закройте смену');
  expect(JSON.stringify(read!.doc)).not.toContain('Черновик');
});

test('block with internal audience cannot be used in a clients article (database)', async () => {
  const blockId = await block('Только для своих: пароль сервисного режима', { audience: 'internal', spaceCode: 'internal' });
  await expect(article(blockId)).rejects.toMatchObject({ code: 'conflict' });
  // Через автосохранение код отвечает тем же, не доходя до базы.
  const plain = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Чек не печатается', audience: 'clients', moduleId, doc: { version: 1, blocks: [p('Текст')] } });
  const state = await solutionEditorState(staffCtx(f.l1), { number: plain.number });
  await expect(saveSolutionDraft(staffCtx(f.l1), { number: plain.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, title: 'Чек', doc: articleDoc(blockId) })).rejects.toMatchObject({
    code: 'conflict',
  });
  // Прямой запрос в базу: триггер использований.
  await expect(rows(f.l1.actor, `update hdk_article_versions set doc = $2 where version_id = $1`, [state!.current.versionId, JSON.stringify(articleDoc(blockId))])).rejects.toMatchObject({ code: '23514' });
  // Во внутренней статье блок допустим.
  expect(await article(blockId, { audience: 'internal' })).toMatchObject({ number: expect.any(Number) });
  // Невидимый автору блок не вставляется: сотрудник с уровнем 0 во "Внутреннем".
  const blind = await staffWithRole('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 0 from hdk_spaces where code = 'internal'`, [blind.userId]);
  const own = await createDraftArticle(staffCtx(blind), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Своя', audience: 'clients', moduleId, doc: { version: 1, blocks: [p('Текст')] } });
  const ownState = await solutionEditorState(staffCtx(blind), { number: own.number });
  await expect(rows(blind.actor, `update hdk_article_versions set doc = $2 where version_id = $1`, [ownState!.current.versionId, JSON.stringify(articleDoc(blockId))])).rejects.toMatchObject({ code: '42501' });
});

test('widening an article with an internal block is refused (database)', async () => {
  const blockId = await block('Внутренний порядок возврата', { audience: 'internal', spaceCode: 'internal' });
  const a = await article(blockId, { audience: 'internal', spaceCode: 'internal' });
  const admin = await staffWithRole('admin');
  await expect(rows(admin.actor, `update hdk_articles set audience = 'clients' where article_id = $1`, [a.articleId])).rejects.toMatchObject({
    code: '23514',
  });
  expect((await pools.root.query(`select audience from hdk_articles where article_id = $1`, [a.articleId])).rows[0].audience).toBe('internal');
});

test('narrowing a block used in a clients article is refused', async () => {
  const blockId = await block('Проверьте фискальный модуль');
  await article(blockId);
  await expect(saveBlockMeta(staffCtx(f.l1), { blockId, audience: 'internal' })).rejects.toMatchObject({ code: 'conflict' });
  await expect(rows(f.l1.actor, `update hdk_reusable_blocks set audience = 'internal' where block_id = $1`, [blockId])).rejects.toMatchObject({ code: '23514' });
  // Неиспользуемый блок сужается, название меняется, с записью в журнале.
  const free = await block('Свободный блок', { publish: false });
  await saveBlockMeta(staffCtx(f.l1), { blockId: free, audience: 'internal', name: 'Свободный блок для своих' });
  expect((await audit('kb.reusable_saved')).at(-1)!.diff).toEqual({ created: false, name: 'Свободный блок для своих', audience: 'internal', from: { name: 'Блок Свободный блок', audience: 'clients' } });
  // Архив используемого блока: конфликт; неиспользуемого: в архиве, в статьи не вставляется.
  await expect(archiveBlock(await l2(), { blockId })).rejects.toMatchObject({ code: 'conflict' });
  await archiveBlock(await l2(), { blockId: free });
  await expect(article(free, { audience: 'internal' })).rejects.toMatchObject({ code: 'forbidden' });
});

test('publishing needs level 4 in every space where the block is used', async () => {
  const blockId = await block('Обновите драйвер принтера');
  // Блок пространства "Для клиентов" использован во внутренней статье.
  await article(blockId, { audience: 'internal', spaceCode: 'internal' });
  await saveBlockDraft(staffCtx(f.l1), { blockId, locale: 'ru', doc: blockDoc('Обновите драйвер принтера до 2.1') });
  // Публикующий "Для клиентов" с уровнем автора во "Внутреннем": ни кодом, ни базой.
  const publisher = await staffWithRole('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 2 from hdk_spaces where code = 'internal'`, [publisher.userId]);
  await expect(publishBlock(staffCtx(publisher), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(rows(publisher.actor, `update hdk_reusable_block_versions set state = 'published' where block_id = $1 and state = 'draft'`, [blockId])).rejects.toMatchObject({ code: '42501' });
  // Автор (уровень 2) не публикует и в своём пространстве.
  await expect(publishBlock(staffCtx(f.l1), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  await pools.root.query(`update hdk_space_members set level = 4 where user_id = $1`, [publisher.userId]);
  expect(await publishBlock(staffCtx(publisher), { blockId, locale: 'ru' })).toMatchObject({ versionNumber: 2 });
});

test('article without the block version in its language is not ready', async () => {
  const blockId = await block('Перезапустите кассу');
  // Узбекская статья с блоком, у которого есть только русская версия.
  const uz = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'uz', title: 'Chek chiqmaydi', audience: 'clients', moduleId, doc: articleDoc(blockId) });
  const state = await solutionEditorState(staffCtx(f.l1), { number: uz.number, locale: 'uz' });
  const ref = { number: uz.number, locale: 'uz', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false };
  expect(await publishSolution(await l2(), ref)).toMatchObject({ status: 'not_ready', readiness: { items: { reusable: false } } });
  await saveBlockDraft(staffCtx(f.l1), { blockId, locale: 'uz', doc: blockDoc('Kassani qayta ishga tushiring') });
  await publishBlock(await l2(), { blockId, locale: 'uz' });
  expect(await publishSolution(await l2(), ref)).toMatchObject({ status: 'published' });
  expect(JSON.stringify((await pools.root.query(`select doc from hdk_published where article_id = $1`, [uz.articleId])).rows[0].doc)).toContain('Kassani qayta ishga tushiring');
});

test('client copy contains the block text and no block id leaks internal content (K-T3)', async () => {
  const blockId = await block('Перезапустите кассу');
  const a = await article(blockId);
  // Один блок дважды: идентификаторы в копии не повторяются.
  const state = await solutionEditorState(staffCtx(f.l1), { number: a.number });
  const twice = { version: 1 as const, blocks: [...articleDoc(blockId).blocks, node(blockId)] };
  await saveSolutionDraft(staffCtx(f.l1), { number: a.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, title: 'Чек не печатается', doc: twice });
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
  const read = await readPublishedSolution(await clientCtx(f.aUser), { number: a.number, locale: 'ru' });
  expect(read).not.toBeNull();
  const text = JSON.stringify(read!.doc);
  expect(text.match(/Перезапустите кассу/g)).toHaveLength(2);
  expect(text).not.toContain(blockId);
  expect(text).not.toContain('reusableBlock');
  expect(text).not.toContain('Блок Перезапустите');
  // Клиент читает копию напрямую: идентификатора блока в строке ему тоже не видно в документе.
  const [row] = await rows(f.aUser.actor, `select doc from hdk_published where article_id = $1`, [a.articleId]);
  expect(JSON.stringify(row!.doc)).not.toContain(blockId);
});

test('search documents are re-queued for every article with the block', async () => {
  const blockId = await block('Перезапустите кассу');
  const a = await article(blockId);
  const b = await article(blockId, { audience: 'internal', spaceCode: 'internal' });
  await publish(a.number);
  await publish(b.number);
  await saveBlockDraft(staffCtx(f.l1), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу дважды') });
  jobs.sent.length = 0;
  expect(await publishBlock(await l2(), { blockId, locale: 'ru' })).toMatchObject({ copies: 2 });
  expect(jobs.sent).toEqual(expect.arrayContaining([{ name: 'kb.index', data: { articleId: a.articleId } }, { name: 'kb.index', data: { articleId: b.articleId } }]));
});

test('client, public and agent read zero rows of the three block tables', async () => {
  const blockId = await block('Перезапустите кассу');
  const a = await article(blockId);
  await publish(a.number);
  const token = await seedAgentToken();
  for (const table of ['hdk_reusable_blocks', 'hdk_reusable_block_versions', 'hdk_reusable_block_usages']) {
    expect(await rows(f.l1.actor, `select 1 from ${table}`), `${table} сотрудником`).not.toEqual([]);
    for (const actor of [f.aUser.actor, f.aAdmin.actor, f.bAdmin.actor, PUBLIC, token.actor] as Actor[]) expect(await rows(actor, `select 1 from ${table}`), `${table} ${actor.type}`).toEqual([]);
  }
  for (const actor of [f.aUser.actor, PUBLIC, token.actor] as Actor[]) {
    await expect(rows(actor, `insert into hdk_reusable_blocks (space_id, name, audience, original_locale) values ('019ac000-0000-7000-8000-000000000002', 'X', 'clients', 'ru')`)).rejects.toMatchObject({ code: '42501' });
    await expect(rows(actor, `insert into hdk_reusable_block_usages (block_id, version_id, article_id, locale) values ($1, uuidv7(), uuidv7(), 'ru')`, [blockId])).rejects.toMatchObject({ code: '42501' });
  }
  // Приложение использований не пишет и под сотрудником: их ставит только база.
  await expect(rows(f.l1.actor, `delete from hdk_reusable_block_usages`)).rejects.toMatchObject({ code: '42501' });
});

test('a rejected article version keeps no usages and does not hold the block audience (K2 states)', async () => {
  const blockId = await block('Проверьте фискальный модуль');
  const a = await article(blockId);
  const state = await solutionEditorState(staffCtx(f.l1), { number: a.number });
  const usages = () => pools.root.query(`select version_id from hdk_reusable_block_usages where block_id = $1`, [blockId]).then((r) => r.rows);
  expect(await usages()).toEqual([{ version_id: state!.current.versionId }]);
  // Автор отклоняет свой черновик (веха K2): отклонённая версия, как прежняя, блок больше не держит.
  await rows(f.l1.actor, `update hdk_article_versions set state = 'rejected' where version_id = $1`, [state!.current.versionId]);
  expect(await usages()).toEqual([]);
  await saveBlockMeta(staffCtx(f.l1), { blockId, audience: 'internal' });
});

test('HDK2 М19: список блоков читает языки всех блоков одним запросом и без документов', async () => {
  const ids = [await block('первый'), await block('второй'), await block('третий', { publish: false })];
  const { result, queries } = await captureQueries(() => listBlocks(staffCtx(f.l1)));
  expect(result.filter((row) => ids.includes(row.blockId)).map((row) => row.languages.ru)).toEqual(
    expect.arrayContaining([{ draft: false, published: true }, { draft: false, published: true }, { draft: true, published: false }]),
  );
  const versionReads = queries.filter((q) => /hdk_reusable_block_versions/.test(q.text));
  expect(versionReads).toHaveLength(1);
  expect(versionReads[0]!.text).not.toMatch(/"doc"/);
});
