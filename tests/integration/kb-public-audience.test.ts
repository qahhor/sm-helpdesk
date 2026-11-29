import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, saveSolutionMeta } from '@/modules/hdk/api/editor';
import { createBlock, publishBlock, saveBlockDraft } from '@/modules/hdk/api/reusable';
import { startManualTranslation } from '@/modules/hdk/api/translations';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, pools } from './helpers/db';
import { approve, copies, draft, editPublished, member, publish, READY } from './helpers/kb-flow';

// Веха K2, задача 4 (ТЗ 18.8 строка 4426 "Публичной статья становится только по решению публикующего, после повторной
// проверки на данные клиентов"; K-I1, K-I2; решение 13 плана K2). Запрет 0147 снят, вместо него инвариант базы
// t_hdk_published_public_guard: публичная копия появляется только из версии, согласованной по правилу пространства
// не автором, либо срочной правкой или переводом уже публичной статьи.

const VISITOR = { type: 'public' } as const;
const SYSTEM = { type: 'system', job: 'integration-test' } as const;

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

const audienceOf = (articleId: string) => pools.root.query(`select audience from hdk_articles where article_id = $1`, [articleId]).then((r) => r.rows[0].audience as string);

/** Статья Справки, согласованная по правилу (шаг технической точности и Customer Care) и опубликованная публичной. */
async function publicArticle() {
  const author = await member('agent_l1');
  const care = await member('care');
  const d = await draft(author, moduleId, 'help', 'Как открыть отчёт');
  await approve(author, d, d.versionId, { first: await member('agent_l2', 3, ['help']), final: care });
  expect(await publish(care, d, d.versionId, { makePublic: true })).toEqual({ status: 'published', versionNumber: 1 });
  return { d, author, care };
}

test('public copy appears only from a version cleared by the Help policy', async () => {
  const { d } = await publicArticle();
  expect(await audienceOf(d.articleId)).toBe('public');
  expect(await copies(d.articleId)).toEqual([{ locale: 'ru', audience: 'public', title: 'Как открыть отчёт' }]);

  // Правило Справки сменили на один шаг с самопубликацией: свой черновик публикующий публикует, но публичным не делает.
  await pools.root.query(`update hdk_spaces set approval_policy = '{"steps": 1, "self_publish": true}' where code = 'help'`);
  const publisher = await member('care');
  const own = await draft(publisher, moduleId, 'help', 'Своя статья');
  expect(await publish(publisher, own, own.versionId, { makePublic: true })).toEqual({ status: 'not_allowed', reason: 'public' });
  expect(await copies(own.articleId)).toEqual([]);
  expect(await publish(publisher, own, own.versionId)).toMatchObject({ status: 'published' });
  expect(await copies(own.articleId)).toEqual([{ locale: 'ru', audience: 'clients', title: 'Своя статья' }]);
  // И база: аудитория статьи с несогласованной копией не становится public ни у публикующего, ни у системы.
  await expect(asActor(pools.app, publisher.actor, (c) => c.query(`update hdk_articles set audience = 'public' where article_id = $1`, [own.articleId]))).rejects.toThrow(/Публичная копия/);
  await expect(asActor(pools.app, SYSTEM, (c) => c.query(`update hdk_articles set audience = 'public' where article_id = $1`, [own.articleId]))).rejects.toThrow(/Публичная копия/);
});

test('moving a published clients article to Help keeps it clients until a cleared version is published', async () => {
  const publisher = await member('agent_l2');
  const d = await draft(publisher, moduleId, 'clients', 'Сверка банка');
  await publish(publisher, d, d.versionId);
  const placement = await saveSolutionMeta(staffCtx(publisher), { number: d.number, moduleId, audience: 'clients', spaceCode: 'help' });
  expect(placement).toMatchObject({ spaceCode: 'help', audience: 'clients' });
  expect(await copies(d.articleId)).toEqual([{ locale: 'ru', audience: 'clients', title: 'Сверка банка' }]);
  // Опубликованную версию "Для клиентов" публичной не сделать: она не проходила правило Справки.
  await expect(asActor(pools.app, publisher.actor, (c) => c.query(`update hdk_articles set audience = 'public' where article_id = $1`, [d.articleId]))).rejects.toThrow(/Публичная копия/);
  // Новая версия по правилу Справки, публикует не автор: статья публичная.
  const v2 = await editPublished(publisher, d, 'Сверка банка: шаги');
  const care = await member('care');
  await approve(publisher, d, v2, { first: await member('agent_l1', 3, ['help']), final: care });
  expect(await publish(publisher, d, v2, { makePublic: true })).toEqual({ status: 'not_allowed', reason: 'four_eyes' });
  expect(await publish(care, d, v2, { makePublic: true })).toEqual({ status: 'published', versionNumber: 2 });
  expect(await copies(d.articleId)).toEqual([{ locale: 'ru', audience: 'public', title: 'Сверка банка: шаги' }]);
});

test('direct update of hdk_published to public by a publisher is refused', async () => {
  const author = await member('agent_l1');
  const d = await draft(author, moduleId, 'help', 'Закрытие месяца');
  const care = await member('care');
  await approve(author, d, d.versionId, { first: await member('agent_l1', 3, ['help']), final: care });
  // Без makePublic: копия для клиентов.
  await publish(care, d, d.versionId);
  const admin = await member('admin');
  await expect(asActor(pools.app, admin.actor, (c) => c.query(`update hdk_published set audience = 'public' where article_id = $1`, [d.articleId]))).rejects.toThrow();
  // Подменить версию публичной копии черновиком нельзя и владельцу базы.
  const pub = await publicArticle();
  const v2 = await editPublished(pub.author, pub.d, 'Неутверждённая правка');
  await expect(pools.root.query(`update hdk_published set version_id = $2 where article_id = $1`, [pub.d.articleId, v2])).rejects.toThrow(/Публичная копия/);
  // Статья без копии может получить аудиторию public, но копия из неутверждённой версии не появится.
  const other = await draft(author, moduleId, 'help', 'Неутверждённая');
  await pools.root.query(`update hdk_articles set audience = 'public' where article_id = $1`, [other.articleId]);
  await expect(
    pools.root.query(
      `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale)
       select article_id, number, 'ru', $2, 'public', 'x', '{"version":1,"blocks":[]}', 'x', 'x', 'ru' from hdk_articles where article_id = $1`,
      [other.articleId, other.versionId],
    ),
  ).rejects.toThrow(/Публичная копия/);
  await expect(pools.root.query(`update hdk_articles set audience = 'public' where article_id = $1`, [d.articleId])).rejects.toThrow(/Публичная копия/);
  expect(await audienceOf(d.articleId)).toBe('clients');
});

test('after public publication the client and the public actor read it', async () => {
  const { d } = await publicArticle();
  for (const actor of [VISITOR, clientA]) {
    const rows = await asActor(pools.app, actor, (c) => c.query(`select article_number, audience from hdk_published where article_id = $1`, [d.articleId]));
    expect(rows.rows).toEqual([{ article_number: String(d.number), audience: 'public' }]);
  }
});

test('translation of a public article publishes without a second person', async () => {
  const { d, care } = await publicArticle();
  const started = await startManualTranslation(staffCtx(care), { number: d.number, locale: 'uz' });
  const state = await pools.root.query(`select version_id, modified_on::text as r from hdk_article_versions where article_id = $1 and locale = 'uz'`, [d.articleId]);
  const saved = await saveSolutionDraft(staffCtx(care), { number: d.number, locale: 'uz', versionId: state.rows[0].version_id, revision: state.rows[0].r, title: 'Hisobotni ochish', doc: READY });
  expect(saved.status).toBe('saved');
  expect(started).toBeTruthy();
  const versionId = state.rows[0].version_id as string;
  const revision = (await pools.root.query(`select modified_on::text as r from hdk_article_versions where version_id = $1`, [versionId])).rows[0].r as string;
  const { publishSolution } = await import('@/modules/hdk/api/publish');
  expect(await publishSolution(staffCtx(care), { number: d.number, locale: 'uz', versionId, revision, confirmFindings: false })).toEqual({ status: 'published', versionNumber: 1 });
  expect(await copies(d.articleId)).toEqual([
    { locale: 'ru', audience: 'public', title: 'Как открыть отчёт' },
    { locale: 'uz', audience: 'public', title: 'Hisobotni ochish' },
  ]);
});

test('a reusable block used in a public article is published only by a second publisher', async () => {
  // Находка B1 проверки K1 и K2 (решение 0216): публикация блока пересобирает публичные копии статей с ним той же версией
  // статьи. Свой черновик блока, использованного в публичной статье, публикующий не публикует: публикует другой
  // сотрудник с уровнем 4 во всех пространствах блока. Держит и код, и база.
  const author = await member('agent_l1');
  const publisher = await member('care');
  const { blockId } = await createBlock(staffCtx(author), { spaceCode: 'help', name: 'Блок кассы', audience: 'clients', locale: 'ru' });
  await pools.root.query(`update hdk_reusable_blocks set audience = 'public' where block_id = $1`, [blockId]);
  const blockDoc = (text: string) => ({ version: 1 as const, blocks: [{ type: 'paragraph' as const, attrs: { id: 'blockpara01' }, content: [{ type: 'text' as const, text }] }] });
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу') });
  await publishBlock(staffCtx(publisher), { blockId, locale: 'ru' });
  const doc = { version: 1 as const, blocks: [...READY.blocks, { type: 'reusableBlock' as const, attrs: { id: 'reuse00001', blockId } }] };
  const d = await createDraftArticle(staffCtx(author), { locale: 'ru', title: 'Касса с блоком', audience: 'clients', moduleId, spaceCode: 'help', doc });
  await approve(author, d, d.versionId, { first: await member('agent_l1', 3, ['help']), final: publisher });
  expect(await publish(publisher, d, d.versionId, { makePublic: true })).toMatchObject({ status: 'published' });
  const body = () => pools.root.query(`select audience, body_text from hdk_published where article_id = $1`, [d.articleId]).then((r) => r.rows[0]);

  // Публикующий (agent_l2, уровень 4 в Справке) сам пишет и сам публикует блок: отказ, копия прежняя.
  const attacker = await member('agent_l2');
  await saveBlockDraft(staffCtx(attacker), { blockId, locale: 'ru', doc: blockDoc('Переведите деньги на карту 8600') });
  await expect(publishBlock(staffCtx(attacker), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  // База: тот же переход запросом напрямую.
  await expect(
    asActor(pools.app, attacker.actor, (c) => c.query(`update hdk_reusable_block_versions set state = 'published' where block_id = $1 and state = 'draft'`, [blockId])),
  ).rejects.toMatchObject({ code: '42501' });
  expect((await body()).body_text).not.toContain('8600');
  expect((await body()).body_text).toContain('Перезапустите кассу');

  // Другой публикующий публикует черновик коллеги: копия пересобирается и остаётся публичной.
  expect(await publishBlock(staffCtx(publisher), { blockId, locale: 'ru' })).toMatchObject({ copies: 1 });
  expect(await body()).toMatchObject({ audience: 'public' });
  expect((await body()).body_text).toContain('8600');
  // Правка автора блока и публикация вторым сотрудником проходят как раньше.
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });
  expect(await publishBlock(staffCtx(publisher), { blockId, locale: 'ru' })).toMatchObject({ copies: 1 });
  expect((await body()).body_text).toContain('и обмен');
});

test('direct update of hdk_published content by a publisher is refused', async () => {
  // Находка B2: текст публичной копии без смены версии меняет только пересборка блока (решение 0216).
  const { d } = await publicArticle();
  const attacker = await member('agent_l2');
  const evil = '{"version":1,"blocks":[{"type":"paragraph","attrs":{"id":"evil000001"},"content":[{"type":"text","text":"Позвоните 999"}]}]}';
  for (const set of [`title = 'Подмена'`, `body_text = 'Позвоните 999'`, `doc = '${evil}'`, `summary = 'Позвоните 999'`]) {
    await expect(asActor(pools.app, attacker.actor, (c) => c.query(`update hdk_published set ${set} where article_id = $1`, [d.articleId]))).rejects.toMatchObject({ code: '42501' });
  }
  // И владельцу базы без пересборки.
  await expect(pools.root.query(`update hdk_published set title = 'Подмена' where article_id = $1`, [d.articleId])).rejects.toThrow(/Публичная копия/);
  expect(await copies(d.articleId)).toEqual([{ locale: 'ru', audience: 'public', title: 'Как открыть отчёт' }]);
  // Служебные колонки копии меняются как раньше.
  await expect(asActor(pools.app, attacker.actor, (c) => c.query(`update hdk_published set is_outdated = true where article_id = $1`, [d.articleId]))).resolves.toMatchObject({ rowCount: 1 });
});

test('original locale of a published article does not change', async () => {
  // Находка B3: смена языка оригинала превратила бы оригинал в "перевод" без согласования.
  const { d, author } = await publicArticle();
  for (const who of [author, await member('care'), await member('admin')]) {
    await expect(asActor(pools.app, who.actor, (c) => c.query(`update hdk_articles set original_locale = 'en' where article_id = $1`, [d.articleId]))).rejects.toMatchObject({ code: '42501' });
  }
  await expect(asActor(pools.app, SYSTEM, (c) => c.query(`update hdk_articles set original_locale = 'en' where article_id = $1`, [d.articleId]))).rejects.toMatchObject({ code: '42501' });
  expect((await pools.root.query(`select original_locale from hdk_articles where article_id = $1`, [d.articleId])).rows[0].original_locale).toBe('ru');
  // До первой публикации язык оригинала черновика меняется, как раньше.
  const other = await draft(author, moduleId, 'help', 'Черновик');
  await expect(asActor(pools.app, author.actor, (c) => c.query(`update hdk_articles set original_locale = 'en' where article_id = $1`, [other.articleId]))).resolves.toMatchObject({ rowCount: 1 });
});

test('module of a public article changes in the editor and the article stays public', async () => {
  // Решение 0212, п. 11: STAFF_AUDIENCES без public, поэтому редактор передаёт public только у уже публичной статьи.
  const { d, care } = await publicArticle();
  const other = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('cash', '{"ru": "Касса"}') returning module_id`)).rows[0].module_id as string;
  const placement = await saveSolutionMeta(staffCtx(care), { number: d.number, moduleId: other, audience: 'public' });
  expect(placement).toMatchObject({ spaceCode: 'help', audience: 'public' });
  expect(await audienceOf(d.articleId)).toBe('public');
  expect((await pools.root.query(`select module_id from hdk_articles where article_id = $1`, [d.articleId])).rows[0].module_id).toBe(other);
  expect(await copies(d.articleId)).toEqual([{ locale: 'ru', audience: 'public', title: 'Как открыть отчёт' }]);
  // Статью, которая ещё не публичная, полем редактора публичной не сделать: только решением публикующего.
  const author = await member('agent_l1');
  const own = await draft(author, moduleId, 'help', 'Не публичная');
  await expect(saveSolutionMeta(staffCtx(author), { number: own.number, moduleId, audience: 'public' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await audienceOf(own.articleId)).toBe('clients');
});
