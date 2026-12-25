import { expect, test } from 'vitest';
import { indexIdeaTexts, removeIdeaFromIndexTx, searchIdeaDocuments } from '@/modules/hdk/api/idea-search';
import { hybridIdeaSearchTx } from '@/modules/hdk/core/search';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { runIdeaIndexJob } from '@/modules/hdi/api/jobs';
import { similarIdeas } from '@/modules/hdi/api/similar';
import { voteIdea } from '@/modules/hdi/api/votes';
import { RATE_RULES } from '../helpers/rate-rules';
import { createStubSearch, setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import { clientCtx, staffWithRole } from './helpers/auth';
import { captureQueries } from './helpers/bulk';
import { withActor } from '@/db/with-actor';
import { asActor, pools, system } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';
import { addIdea } from './isolation/ideas-fixture';

// Индекс и похожие идеи при наборе (ТЗ FR-IDEA-02, 10.4; план M7, задача 3, решение 23).

const TITLE = 'Печать накладных пачкой за день';
const QUERY = 'печать накладных пачкой';
const rowsOf = (ideaId: string) =>
  pools.root.query(`select locale, title, audience from hdk_search_documents where kind = 'idea' and ref_id = $1 order by locale`, [ideaId]).then((r) => r.rows);

test('пустой индекс при недоступном векторе оставляет словесный поиск по разрешённым документам', async () => {
  const f = await seedTwoOrgs();
  const shown = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: TITLE });
  await runIdeaIndexJob(system, { ideaId: shown.ideaId });
  const stub = createStubSearch();
  setSearchForTests(stub, stub);
  setSearchKeysForTests({ client: crypto.randomUUID(), staff: crypto.randomUUID() });
  setEmbedderForTests({ name: 'stub', dimensions: 1024, embed: async () => { throw new Error('нет векторов'); } });
  try {
    const found = await similarIdeas(await clientCtx(f.aUser), { text: QUERY, locale: 'ru' });
    expect(stub.calls).toBeGreaterThan(0);
    expect(found.map(row => row.number)).toEqual([shown.number]);
  } finally {
    setSearchForTests(null);
    setSearchKeysForTests(null);
    setEmbedderForTests(null);
  }
});

test('только триграммы: с опечаткой получаем тот же порядок идей, что и прямым сравнением заголовков', async () => {
  const f = await seedTwoOrgs();
  const { actor } = await clientCtx(f.aUser);
  // Полнотекстового совпадения нет, включая повторяющиеся заголовки. Проверяем оба направления word_similarity.
  const text = 'exportatiox';
  for (const title of ['Exportation report', 'Exportation report', 'Exportati', 'Shipment status']) {
    const { ideaId } = await addIdea(f.orgB.orgId, f.bUser, 'open', { title, locale: 'en' });
    await pools.root.query(
      `insert into hdk_search_documents (ref_id, kind, locale, title, body_text, audience)
       values ($1, 'idea', 'en', $2, $2, 'clients')`, [ideaId, title]);
  }
  const { rows } = await asActor(pools.app, actor, client => client.query(
    `select ref_id from (
       select ref_id, search_document_id, case when char_length(title_key) >= char_length($1)
         then word_similarity($1, title_key) else word_similarity(title_key, $1) end as sim
       from hdk_search_documents where kind = 'idea' and locale = 'en' and audience = 'clients'
     ) scored where sim >= 0.5 order by sim desc, search_document_id limit 20`, [text]));
  expect(rows).toHaveLength(3);
  const hits = await withActor(actor, tx => hybridIdeaSearchTx(tx, { text, locales: ['en'], vector: null }));
  expect(hits.toSorted((a, b) => b.rrf - a.rrf).map(hit => [hit.ideaId, hit.lists]))
    .toEqual(rows.map(row => [row.ref_id, 1]));
});

test('только вектор: HNSW сохраняет состав, порядок и расстояния точного поиска под тем же клиентом', async () => {
  const f = await seedTwoOrgs();
  const { actor } = await clientCtx(f.aUser);
  // Вектор запроса вдоль первой оси. Расстояния 0,2 и 0,4 проходят порог, 1 не проходит.
  // Ни одного общего слова с запросом, совпадение по заголовку тоже исключено.
  const vector = (x: number, y: number) => [x, y, ...Array<number>(1022).fill(0)];
  const ids: string[] = [];
  for (const [title, x, y] of [['Сезонные скидки', 4, 3], ['Цена товара', 3, 4], ['План визитов', 0, 1]] as const) {
    const { ideaId } = await addIdea(f.orgB.orgId, f.bUser, 'open', { title });
    ids.push(ideaId);
    await pools.root.query(
      `insert into hdk_search_documents (ref_id, kind, locale, title, body_text, audience, embedding)
       values ($1, 'idea', 'ru', $2, $2, 'clients', $3::vector)`,
      [ideaId, title, JSON.stringify(vector(x, y))],
    );
  }
  const { queries, result } = await captureQueries(() => withActor(actor, tx =>
    hybridIdeaSearchTx(tx, { text: QUERY, vector: vector(1, 0), locales: ['ru', 'uz', 'en'] })));
  const query = queries.find(q => q.text.includes('from hdk_search_documents v'));
  expect(query).toBeDefined();
  const ranked = result.toSorted((a, b) => b.rrf - a.rrf);
  expect(ranked.map(hit => [hit.ideaId, hit.locale, hit.lists])).toEqual([[ids[0], 'ru', 1], [ids[1], 'ru', 1]]);
  expect(ranked[0]!.distance).toBeCloseTo(0.2);
  expect(ranked[1]!.distance).toBeCloseTo(0.4);

  // Маленькая таблица обычно даёт полный просмотр. Принуждаем оба плана только в тесте,
  // в отдельных транзакциях приложения, с тем же актором, SQL и параметрами.
  const run = (indexed: boolean) => asActor(pools.app, actor, async client => {
    await client.query("set local hnsw.iterative_scan = 'relaxed_order'");
    await client.query('set local enable_bitmapscan = off');
    if (indexed) {
      await client.query('set local enable_seqscan = off');
      await client.query('set local enable_sort = off');
    } else {
      await client.query('set local enable_indexscan = off');
      await client.query('set local enable_indexonlyscan = off');
    }
    const rows = await client.query(`explain (analyze, costs off) ${query!.text}`, query!.values);
    const plan = rows.rows.map(row => row['QUERY PLAN']).join('\n');
    // У lookup тоже есть псевдоним v. EXPLAIN различает их числовым суффиксом.
    expect(plan).toMatch(indexed
      ? /Index Scan using hdk_search_documents_i5 on hdk_search_documents v(?:_\d+)? .*rows=[1-9]/
      : /Seq Scan on hdk_search_documents v(?:_\d+)? .*rows=[1-9]/);
    return (await client.query(query!.text, query!.values)).rows.sort((a, b) => b.rrf - a.rrf);
  });
  const exact = await run(false);
  expect(exact.map(row => row.ref_id)).toEqual(ids.slice(0, 2));
  expect(await run(true)).toEqual(exact);
});

test('две организации видят идеи в том же порядке, перевод и общий счётчик, но у каждого свой голос', async () => {
  const f = await seedTwoOrgs();
  const a = await clientCtx(f.aUser);
  const b = await clientCtx(f.bUser);
  const first = await addIdea(f.orgB.orgId, f.bUser, 'shortlisted', { title: TITLE });
  const second = await addIdea(f.orgA.orgId, f.aUser, 'open', { title: 'Печать ценников' });
  await pools.root.query(
    `insert into hdi_idea_translations (idea_id, locale, title, body, is_machine, status, source_hash)
     values ($1, 'en', 'Batch printing', 'Print all invoices at once', true, 'machine', repeat('a', 64))`, [first.ideaId],
  );
  for (const ref of [first, second]) await runIdeaIndexJob(system, { ideaId: ref.ideaId });
  await voteIdea(a, { number: first.number });
  await voteIdea(b, { number: second.number });
  const input = { text: QUERY, locale: 'en' } as const;
  for (const ctx of [a, b]) {
    const hits = await searchIdeaDocuments(ctx.actor, { ...input, limit: 5 });
    expect(hits.map(hit => [hit.ideaId, hit.locale])).toEqual([[first.ideaId, 'ru'], [second.ideaId, 'ru']]);
    expect(await similarIdeas(ctx, input)).toEqual([
      { number: first.number, title: 'Batch printing', voteCount: 1, status: 'shortlisted', voted: ctx === a, isMachine: true },
      { number: second.number, title: 'Печать ценников', voteCount: 1, status: 'open', voted: ctx === b, isMachine: false },
    ]);
  }
});

test('устаревшие документы отклонённой, объединённой и скрытой идей не дают карточек даже их автору', async () => {
  const f = await seedTwoOrgs();
  const shown = await addIdea(f.orgA.orgId, f.aUser, 'open', { title: TITLE });
  await runIdeaIndexJob(system, { ideaId: shown.ideaId });
  const ids = [shown.ideaId];
  for (const status of ['pending_review', 'declined', 'merged']) {
    const hidden = await addIdea(f.orgB.orgId, f.bUser, status, { title: TITLE, mergedInto: status === 'merged' ? shown.ideaId : undefined });
    await indexIdeaTexts(system, { ideaId: hidden.ideaId, moduleId: null, texts: [{ locale: 'ru', title: TITLE, body: QUERY }] });
    ids.push(hidden.ideaId);
  }
  // И SQL, и отставшая копия в Typesense ещё считают все четыре идеи опубликованными.
  const stub = createStubSearch();
  await stub.upsert('ideas', ids.map(id => ({
    id: `${id}_ru`, version: 1, idea_id: id, status: 'open', locale: 'ru', title_ru: TITLE,
  })));
  setSearchForTests(stub, stub);
  setSearchKeysForTests({ client: crypto.randomUUID(), staff: crypto.randomUUID() });
  try {
    const input = { text: QUERY, locale: 'ru' } as const;
    for (const indexed of [true, false]) {
      if (!indexed) stub.failWith('timeout');
      for (const user of [f.aUser, f.bUser]) {
        const ctx = await clientCtx(user);
        const hits = await searchIdeaDocuments(ctx.actor, { ...input, limit: 5 });
        expect(hits.map(hit => hit.ideaId).sort()).toEqual(ids.toSorted());
        expect(await similarIdeas(ctx, input)).toEqual([
          { number: shown.number, title: TITLE, voteCount: 0, status: 'open', voted: false, isMachine: false },
        ]);
      }
    }
    expect(stub.calls).toBeGreaterThan(0);
  } finally {
    setSearchForTests(null);
    setSearchKeysForTests(null);
  }
});

test('идея на модерации и отклонённая не находятся; после публикации находится, без названия организации в ответе', async () => {
  const f = await seedTwoOrgs();
  const pending = await addIdea(f.orgB.orgId, f.bUser, 'pending_review', { title: TITLE });
  const declined = await addIdea(f.orgB.orgId, f.bUser, 'declined', { title: TITLE, published: true });
  for (const ref of [pending, declined]) {
    await runIdeaIndexJob(system, { ideaId: ref.ideaId });
    expect(await rowsOf(ref.ideaId)).toEqual([]);
  }
  const ctx = await clientCtx(f.aUser);
  expect(await similarIdeas(ctx, { text: QUERY, locale: 'ru' })).toEqual([]);
  // Публикация: показ организации включён, но в индексе и ответе названия нет.
  await pools.root.query(`update hdi_ideas set status = 'open', show_org = true, author_org_name = $2 where idea_id = $1`, [pending.ideaId, f.orgB.name]);
  await runIdeaIndexJob(system, { ideaId: pending.ideaId });
  expect(await rowsOf(pending.ideaId)).toEqual([{ locale: 'ru', title: TITLE, audience: 'clients' }]);
  const found = await similarIdeas(ctx, { text: QUERY, locale: 'ru' });
  expect(found).toEqual([{ number: pending.number, title: TITLE, voteCount: 0, status: 'open', voted: false, isMachine: false }]);
  expect(JSON.stringify(found)).not.toContain(f.orgB.name);
  expect(JSON.stringify(await pools.root.query(`select * from hdk_search_documents where ref_id = $1`, [pending.ideaId]).then((r) => r.rows))).not.toContain(f.orgB.name);
  // Меньше трёх слов: не ищется.
  expect(await similarIdeas(ctx, { text: 'печать накладных', locale: 'ru' })).toEqual([]);
});

test('после перевода идея находится на других языках с заголовком на языке пользователя; не прошедший сверку перевод не индексируется', async () => {
  const f = await seedTwoOrgs();
  const idea = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: TITLE });
  await pools.root.query(
    `insert into hdi_idea_translations (idea_id, locale, title, body, is_machine, status, source_hash) values
       ($1, 'en', 'Batch printing of daily invoices', 'Print all invoices of the day with one button', true, 'machine', repeat('a', 64)),
       ($1, 'uz', 'Kunlik yuk xatlarini bosib chiqarish', 'Bitta tugma bilan', true, 'rejected', repeat('a', 64))`,
    [idea.ideaId],
  );
  await runIdeaIndexJob(system, { ideaId: idea.ideaId });
  expect((await rowsOf(idea.ideaId)).map((r) => r.locale)).toEqual(['en', 'ru']);
  const ctx = await clientCtx(f.aUser);
  expect(await similarIdeas(ctx, { text: 'batch printing invoices', locale: 'en' })).toEqual([
    { number: idea.number, title: 'Batch printing of daily invoices', voteCount: 0, status: 'open', voted: false, isMachine: true },
  ]);
  // На узбекском перевода нет (не прошёл сверку): поиск по-русски даёт оригинал.
  expect((await similarIdeas(ctx, { text: QUERY, locale: 'uz' }))[0]).toMatchObject({ title: TITLE, isMachine: false });
});

test('объединение снимает идею из индекса в той же транзакции модератора; свой голос виден в ответе', async () => {
  const f = await seedTwoOrgs();
  const target = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Печать накладных одной кнопкой' });
  const source = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: TITLE });
  for (const ref of [target, source]) await runIdeaIndexJob(system, { ideaId: ref.ideaId });
  const ctx = await clientCtx(f.aUser);
  await voteIdea(ctx, { number: target.number });
  const product = (await staffWithRole('product')).actor;
  await asActor(pools.app, product, async (c) => {
    await c.query(`update hdi_ideas set status = 'merged', merged_into_id = $2 where idea_id = $1`, [source.ideaId, target.ideaId]);
    await c.query(`delete from hdk_search_documents where kind = 'idea' and ref_id = $1`, [source.ideaId]);
  });
  expect(await rowsOf(source.ideaId)).toEqual([]);
  const found = await similarIdeas(ctx, { text: QUERY, locale: 'ru' });
  expect(found.map((i) => [i.number, i.voted, i.voteCount])).toEqual([[target.number, true, 1]]);
  // Агент первой линии строки идей не снимает (политика: только модератор идей и публикующие решения).
  const l1 = (await staffWithRole('agent_l1')).actor;
  expect(await asActor(pools.app, l1, (c) => c.query(`delete from hdk_search_documents where kind = 'idea'`)).then((r) => r.rowCount)).toBe(0);
});

test('removeIdeaFromIndexTx снимает строки идеи; даже со строкой в индексе объединённая не предлагается', async () => {
  const f = await seedTwoOrgs();
  const idea = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: TITLE });
  await runIdeaIndexJob(system, { ideaId: idea.ideaId });
  const other = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Другая идея' });
  await pools.root.query(`update hdi_ideas set status = 'merged', merged_into_id = $2 where idea_id = $1`, [idea.ideaId, other.ideaId]);
  expect(await similarIdeas(await clientCtx(f.aUser), { text: QUERY, locale: 'ru' })).toEqual([]);
  expect(await withActor(system, (tx) => removeIdeaFromIndexTx(tx, idea.ideaId))).toBe(1);
  expect(await rowsOf(idea.ideaId)).toEqual([]);
});

test('решение 20: похожие идеи не чаще 30 раз в минуту на пользователя', async () => {
  const f = await seedTwoOrgs();
  const ctx = await clientCtx(f.aAdmin);
  for (let i = 0; i < RATE_RULES.ideaSearchPerUser.limit; i++) await similarIdeas(ctx, { text: `${QUERY} ${i}`, locale: 'ru' });
  await expect(similarIdeas(ctx, { text: QUERY, locale: 'ru' })).rejects.toMatchObject({ code: 'rate_limited' });
});
