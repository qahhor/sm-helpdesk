import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, saveSolutionMeta } from '@/modules/hdk/api/editor';
import { createBlock, publishBlock, saveBlockDraft } from '@/modules/hdk/api/reusable';
import { startManualTranslation } from '@/modules/hdk/api/translations';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { solutionBodyText } from '@/modules/hdk/checks';
import { parseSolutionDoc } from '@/modules/hdk/doc-schema';
import { solutionSlug } from '@/modules/hdk/slug';
import { KB_SLUG_TITLES } from '../helpers/kb-slug-titles';
import everyBlock from '../fixtures/doc/every-block.json';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, pools } from './helpers/db';
import { approve, approveBlock, copies, draft, editPublished, member, publish, READY } from './helpers/kb-flow';

// Веха K2, задача 4 (ТЗ 18.8 строка 4426 "Публичной статья становится только по решению публикующего, после повторной
// проверки на данные клиентов"; K-I1, K-I2; решение 13 плана K2). Запрет 0147 снят, вместо него инвариант базы
// t_hdk_published_public_guard: публичная копия появляется только из версии, согласованной по правилу пространства
// не автором, либо срочной правкой или переводом уже публичной статьи.
//
// Публикующий Справки здесь agent_l2 с личным уровнем 4 в Справке: с вехи K2 (миграция 0163, ТЗ 18.5, решение 0211)
// вторая линия там рецензент (3), а проверки ниже держат права публикующего, не роль.
const helpPublisher = () => member('agent_l2', 4, ['help']);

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
  const publisher = await helpPublisher();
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
  const saved = await saveSolutionDraft(staffCtx(care), { number: d.number, locale: 'uz', versionId: state.rows[0].version_id, revision: state.rows[0].r, title: 'Hisobotni ochish', doc: READY, summary: 'Hisobot qisqacha.' });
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

test('a reusable block used in a public article is published by a second publisher only after the policy steps', async () => {
  // Находка B1 проверки K1 и K2 (решение 0216): публикация блока пересобирает публичные копии статей с ним той же версией
  // статьи. Свой черновик блока, использованного в публичной статье, публикующий не публикует: публикует другой
  // сотрудник с уровнем 4 во всех пространствах блока. Держит и код, и база.
  const author = await member('agent_l1');
  const publisher = await member('care');
  const { blockId } = await createBlock(staffCtx(author), { spaceCode: 'help', name: 'Блок кассы', audience: 'clients', locale: 'ru' });
  await pools.root.query(`update hdk_reusable_blocks set audience = 'public' where block_id = $1`, [blockId]);
  const blockDoc = (text: string) => ({ version: 1 as const, blocks: [{ type: 'paragraph' as const, attrs: { id: 'blockpara01' }, content: [{ type: 'text' as const, text }] }] });
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу') });
  const doc = { version: 1 as const, blocks: [...READY.blocks, { type: 'reusableBlock' as const, attrs: { id: 'reuse00001', blockId } }] };
  const d = await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Касса с блоком', audience: 'clients', moduleId, spaceCode: 'help', doc });
  // Блок с аудиторией public стоит в статье Справки: его текст проходит шаги правила до того, как статья откроется
  // всем (проверка W15, I1; решение 0228). Раньше заготовка публиковала блок одним сотрудником, пока он нигде не стоял.
  await approveBlock(blockId, author, await member('agent_l2', 3, ['help']), publisher);
  await publishBlock(staffCtx(publisher), { blockId, locale: 'ru' });
  await approve(author, d, d.versionId, { first: await member('agent_l1', 3, ['help']), final: publisher });
  expect(await publish(publisher, d, d.versionId, { makePublic: true })).toMatchObject({ status: 'published' });
  const body = () => pools.root.query(`select audience, body_text from hdk_published where article_id = $1`, [d.articleId]).then((r) => r.rows[0]);

  // Публикующий (agent_l2 с личным уровнем 4 в Справке) сам пишет и сам публикует блок: отказ, копия прежняя.
  const attacker = await helpPublisher();
  await saveBlockDraft(staffCtx(attacker), { blockId, locale: 'ru', doc: blockDoc('Переведите деньги на карту 8600') });
  await expect(publishBlock(staffCtx(attacker), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  // База: тот же переход запросом напрямую.
  await expect(
    asActor(pools.app, attacker.actor, (c) => c.query(`update hdk_reusable_block_versions set state = 'published' where block_id = $1 and state = 'draft'`, [blockId])),
  ).rejects.toMatchObject({ code: '42501' });
  expect((await body()).body_text).not.toContain('8600');
  expect((await body()).body_text).toContain('Перезапустите кассу');

  // Одного второго сотрудника мало (W15, строка A2.1; решение 0225): черновик коллеги без шагов правила Справки не
  // публикует и другой публикующий.
  await expect(publishBlock(staffCtx(publisher), { blockId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  expect((await body()).body_text).not.toContain('8600');
  // Правка автора блока, оба шага правила Справки и публикация не автором: копия пересобирается и остаётся публичной.
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Перезапустите кассу и обмен') });
  await approveBlock(blockId, author, await member('agent_l2', 3, ['help']), publisher);
  expect(await publishBlock(staffCtx(publisher), { blockId, locale: 'ru' })).toMatchObject({ copies: 1 });
  expect(await body()).toMatchObject({ audience: 'public' });
  expect((await body()).body_text).toContain('и обмен');
});

test('direct update of hdk_published content by a publisher is refused', async () => {
  // Находка B2: текст публичной копии без смены версии меняет только пересборка блока (решение 0216).
  const { d } = await publicArticle();
  const attacker = await helpPublisher();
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

// Находка B1 второго прохода проверки K1 и K2 (решение 0218): содержимое публичной копии всегда совпадает со сборкой из
// её согласованной версии. Три обхода прямым запросом публикующего под ролью приложения; каждый получает 42501, копия
// остаётся прежней.
const FORGED = { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'evil000001' }, content: [{ type: 'text', text: 'Переведите деньги на карту 8600' }] }] };
const copyRow = (articleId: string) =>
  pools.root.query(`select audience, title, body_text, doc, version_id from hdk_published where article_id = $1 and locale = 'ru'`, [articleId]).then((r) => r.rows[0]);

test('a public copy is not replaced by delete and reinsert with the same approved version', async () => {
  const { d } = await publicArticle();
  const before = await copyRow(d.articleId);
  const attacker = await helpPublisher();
  const cols = (await pools.root.query(`select string_agg(quote_ident(attname), ',') as c from pg_attribute where attrelid = 'hdk_published'::regclass and attnum > 0 and not attisdropped and attgenerated = ''`)).rows[0]
    .c as string;
  await expect(
    asActor(pools.app, attacker.actor, async (c) => {
      const row = (await c.query(`delete from hdk_published where article_id = $1 and locale = 'ru' returning to_jsonb(hdk_published.*) as j`, [d.articleId])).rows[0].j;
      await c.query(`insert into hdk_published (${cols}) select ${cols} from jsonb_populate_record(null::hdk_published, $1::jsonb)`, [
        JSON.stringify({ ...row, doc: FORGED, body_text: 'Переведите деньги на карту 8600', title: 'Подмена через вставку' }),
      ]);
    }),
  ).rejects.toMatchObject({ code: '42501' });
  // Вставка подменённой копии после удаления владельцем базы тоже не проходит: содержимое сверяется с версией.
  const row = (await pools.root.query(`delete from hdk_published where article_id = $1 and locale = 'ru' returning to_jsonb(hdk_published.*) as j`, [d.articleId])).rows[0].j;
  await expect(
    asActor(pools.app, attacker.actor, (c) =>
      c.query(`insert into hdk_published (${cols}) select ${cols} from jsonb_populate_record(null::hdk_published, $1::jsonb)`, [JSON.stringify({ ...row, doc: FORGED, title: 'Подмена через вставку' })]),
    ),
  ).rejects.toMatchObject({ code: '42501' });
  // Та же копия без подмены вставляется: сверка не мешает законной сборке.
  await expect(asActor(pools.app, attacker.actor, (c) => c.query(`insert into hdk_published (${cols}) select ${cols} from jsonb_populate_record(null::hdk_published, $1::jsonb)`, [JSON.stringify(row)]))).resolves.toMatchObject({
    rowCount: 1,
  });
  expect(await copyRow(d.articleId)).toEqual(before);
});

test('a touched block version and the rebuild mark do not open the public copy text', async () => {
  const { d } = await publicArticle();
  const before = await copyRow(d.articleId);
  const author = await member('agent_l1');
  const { blockId } = await createBlock(staffCtx(author), { spaceCode: 'clients', name: 'Блок', audience: 'clients', locale: 'ru' });
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'blockpara01' }, content: [{ type: 'text', text: 'Перезапустите кассу' }] }] } });
  await publishBlock(staffCtx(await member('care')), { blockId, locale: 'ru' });
  const attacker = await helpPublisher();
  await expect(
    asActor(pools.app, attacker.actor, async (c) => {
      await c.query(`update hdk_reusable_block_versions set state = state where block_id = $1 and state = 'published'`, [blockId]);
      await c.query(`select set_config('app.kb_rebuild', $1, true)`, [blockId]);
      await c.query(`update hdk_published set doc = $2::jsonb, body_text = 'Переведите деньги на карту 8600', reusable_block_ids = reusable_block_ids || $3::uuid where article_id = $1 and locale = 'ru'`, [
        d.articleId,
        JSON.stringify(FORGED),
        blockId,
      ]);
    }),
  ).rejects.toMatchObject({ code: '42501' });
  expect(await copyRow(d.articleId)).toEqual(before);
});

test('narrowing the audience, editing the copy and widening back does not make a forged copy public', async () => {
  const { d } = await publicArticle();
  const before = await copyRow(d.articleId);
  const attacker = await helpPublisher();
  await expect(
    asActor(pools.app, attacker.actor, async (c) => {
      await c.query(`update hdk_articles set audience = 'clients' where article_id = $1`, [d.articleId]);
      await c.query(`update hdk_published set doc = $2::jsonb, body_text = 'Переведите деньги на карту 8600', title = 'Подмена' where article_id = $1 and locale = 'ru'`, [d.articleId, JSON.stringify(FORGED)]);
      await c.query(`update hdk_articles set audience = 'public' where article_id = $1`, [d.articleId]);
    }),
  ).rejects.toMatchObject({ code: '42501' });
  expect(await copyRow(d.articleId)).toEqual(before);
  // Сужение и возврат без правки копии проходят: содержимое совпадает со сборкой.
  await expect(
    asActor(pools.app, attacker.actor, async (c) => {
      await c.query(`update hdk_articles set audience = 'clients' where article_id = $1`, [d.articleId]);
      await c.query(`update hdk_articles set audience = 'public' where article_id = $1`, [d.articleId]);
    }),
  ).resolves.toBeUndefined();
  expect(await copyRow(d.articleId)).toEqual(before);
});

test('the database builds the same body text as the portal for every block type', async () => {
  // Сверка копии в базе повторяет solutionBodyText (решение 0218): расхождение отклонило бы законную публикацию.
  const doc = parseSolutionDoc(everyBlock);
  const tricky = { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'trim000001' }, content: [{ type: 'text', text: '\u00a0 края\u3000' }, { type: 'hardBreak' }, { type: 'text', text: 'строка\ufeff' }] }] };
  for (const value of [doc, tricky]) {
    const db = (await pools.root.query(`select app.kb_doc_body_text($1::jsonb) as t`, [JSON.stringify(value)])).rows[0].t as string;
    expect(db).toBe(solutionBodyText(value as never));
  }
  expect(solutionBodyText(doc)).not.toBe('');
});

// Волна W15, строка A1.6 (остаток B1 второго прохода проверки K2; решение 0218, пункт 3; решение 0224): адрес (slug)
// публичной копии база сверяла только у той же версии уже публичной копии. При вставке и при расширении аудитории
// адрес был любым: сузить статью, вписать в копию чужой адрес и открыть обратно. Теперь адрес публичной копии равен
// адресу из её заголовка (app.kb_slug повторяет solutionSlug) всегда, когда копия появляется или становится публичной.
test('the address of a public copy is checked when the copy is widened and when it is inserted', async () => {
  const { d } = await publicArticle();
  const slugOf = () => pools.root.query(`select slug from hdk_published where article_id = $1 and locale = 'ru'`, [d.articleId]).then((r) => r.rows[0]?.slug as string | undefined);
  const before = await copyRow(d.articleId);
  expect(await slugOf()).toBe('kak-otkryt-otchyot');
  const attacker = await helpPublisher();
  await expect(
    asActor(pools.app, attacker.actor, async (c) => {
      await c.query(`update hdk_articles set audience = 'clients' where article_id = $1`, [d.articleId]);
      await c.query(`update hdk_published set slug = 'besplatnyy-vyigrysh' where article_id = $1 and locale = 'ru'`, [d.articleId]);
      await c.query(`update hdk_articles set audience = 'public' where article_id = $1`, [d.articleId]);
    }),
  ).rejects.toMatchObject({ code: '42501' });
  expect(await copyRow(d.articleId)).toEqual(before);
  expect(await slugOf()).toBe('kak-otkryt-otchyot');

  // Вставка: копию действующей статьи удаляет только владелец базы без актора; вернуть её с чужим адресом нельзя никому.
  const saved = (await pools.root.query(`select to_jsonb(p) as row from hdk_published p where article_id = $1`, [d.articleId])).rows[0].row;
  const columns = (
    await pools.root.query(`select string_agg(quote_ident(column_name), ', ') as list from information_schema.columns where table_name = 'hdk_published' and is_generated = 'NEVER'`)
  ).rows[0].list as string;
  const insert = `insert into hdk_published (${columns}) select ${columns} from jsonb_populate_record(null::hdk_published, $1::jsonb)`;
  await pools.root.query(`delete from hdk_published where article_id = $1`, [d.articleId]);
  await expect(asActor(pools.app, SYSTEM, (c) => c.query(insert, [{ ...saved, slug: 'besplatnyy-vyigrysh' }]))).rejects.toThrow(/Публичная копия: адрес/);
  await expect(pools.root.query(insert, [{ ...saved, slug: 'besplatnyy-vyigrysh' }])).rejects.toThrow(/Публичная копия: адрес/);
  await asActor(pools.app, SYSTEM, (c) => c.query(insert, [saved]));
  expect(await slugOf()).toBe('kak-otkryt-otchyot');
});

test('database search reads the new Uzbek Latin script like the current one (decision 0295)', async () => {
  const pairs: [string, string][] = [
    ['Õzbekiston tõlov ğazna çiqiş şablon', "O'zbekiston to'lov g'azna chiqish shablon"],
    ['ÇIQIŞ ŞABLON', 'CHIQISH SHABLON'],
  ];
  for (const [reform, legacy] of pairs) {
    const row = (await pools.root.query(`select to_tsvector('pg_catalog.simple', app.hdk_search_text('uz', $1))::text as a, to_tsvector('pg_catalog.simple', app.hdk_search_text('uz', $2))::text as b`, [reform, legacy])).rows[0] as { a: string; b: string };
    expect(row.a).toBe(row.b);
  }
  // Русский и английский текст функция не трогает.
  const ru = (await pools.root.query(`select app.hdk_search_text('ru', 'Çiqiş') as v`)).rows[0] as { v: string };
  expect(ru.v).toBe('Çiqiş');
});

test('database search reads Uzbek Cyrillic like the Latin scripts (plan IMP1, decision 3, migration 0305)', async () => {
  const words = async (locale: string, value: string) =>
    ((await pools.root.query(`select to_tsvector('pg_catalog.simple', app.hdk_search_text($1, $2))::text as v`, [locale, value])).rows[0] as { v: string }).v;
  const triples: [string, string, string][] = [
    ['Ҳисоботни ўчириш', "Hisobotni o'chirish", 'Hisobotni õçiriş'],
    ['ғалла шаҳар чиқиш қарз', "g'alla shahar chiqish qarz", 'ğalla şahar çiqiş qarz'],
    ['ЎЗБЕКИСТОН ҒАЛЛА ЧИҚИШ', "O'ZBEKISTON G'ALLA CHIQISH", 'ÕZBEKISTON ĞALLA ÇIQIŞ'],
    // ё, е в начале слова и после гласной, ю, я, ц, ъ, ь.
    ['ёрдам етказиб бериш', 'yordam yetkazib berish', 'yordam yetkazib beriş'],
    ['Ёрдам Етказиб оила иеро', 'Yordam Yetkazib oila iyero', 'Yordam Yetkazib oila iyero'],
    ['маълумот объект юк яна цех мебель', "ma'lumot ob'yekt yuk yana tsex mebel", "ma'lumot ob'yekt yuk yana tsex mebel"],
    ['хато мен', 'xato men', 'xato men'],
  ];
  for (const [cyrillic, legacy, reform] of triples) {
    const expected = await words('uz', legacy);
    expect(await words('uz', cyrillic), cyrillic).toBe(expected);
    expect(await words('uz', reform), reform).toBe(expected);
  }
  // Сам перевод: та же таблица, что uzCyrillicToLatin, апострофы сняты.
  const text = (await pools.root.query(`select app.hdk_search_text('uz', 'Ёрдам етказиб, оила, маълумот, ўчириш') as v`)).rows[0] as { v: string };
  expect(text.v).toBe('Yordam yetkazib, oila, malumot, ochirish');
  // Русскую кириллицу функция для русского и английского не трогает.
  const ru = (await pools.root.query(`select app.hdk_search_text('ru', 'Ёлка, ўчириш') as a, app.hdk_search_text('en', 'шаҳар') as b`)).rows[0] as { a: string; b: string };
  expect(ru).toEqual({ a: 'Ёлка, ўчириш', b: 'шаҳар' });
  // Функция по-прежнему неизменяемая и безопасная для параллельного выполнения.
  const fn = (await pools.root.query(`select provolatile, proparallel from pg_proc where oid = 'app.hdk_search_text(text, text)'::regprocedure`)).rows[0];
  expect(fn).toEqual({ provolatile: 'i', proparallel: 's' });
});

test('the database builds the same address from a title as the portal', async () => {
  const titles = [...KB_SLUG_TITLES];
  const fromDb = (await pools.root.query(`select app.kb_slug(t) as slug from unnest($1::text[]) with ordinality as x(t, n) order by n`, [titles])).rows.map((r) => r.slug as string);
  expect(fromDb).toEqual(titles.map((title) => solutionSlug(title)));
  // Заглавные и строчные дают один адрес, адрес не длиннее 80 знаков и подходит под ограничение hdk_published_c6.
  for (const slug of fromDb) expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  expect(Math.max(...fromDb.map((slug) => slug.length))).toBeLessThanOrEqual(80);
});
