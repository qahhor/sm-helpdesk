import { afterEach, beforeEach, expect, test } from 'vitest';
import { type Actor, withActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { cleanupArticleViews } from '@/modules/hdk/api/article-metrics';
import { suggestTitlesAs } from '@/modules/hdk/api/kb-search';
import { cleanupSuggestMisses } from '@/modules/hdk/api/misses';
import { publicArticlePage, publicSimilarKb } from '@/modules/hdk/api/public';
import { reconcileSearchIndex, runIndexJob } from '@/modules/hdk/api/search-jobs';
import { cleanupSearchLog } from '@/modules/hdk/api/search-log';
import { moveArticle } from '@/modules/hdk/api/spaces';
import { hybridSearchTx } from '@/modules/hdk/core/search';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder, stubVector } from '@/modules/hdk/embeddings/stub';
import { staffCtx } from './helpers/auth';
import { captureQueries, planOf, seedBulkSolutions } from './helpers/bulk';
import { asActor, clientA, pools } from './helpers/db';
import { article, type ReaderStaff, readerStaff, section } from './helpers/kb-reader';

// План HDK2, часть Г (масштаб без правок RLS). Каждая проверка смотрит, сколько строк читает показ, а не время: число
// строк не зависит от нагрузки машины.

const VISITOR: Actor = { type: 'public' };
let staff: ReaderStaff;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
});
afterEach(() => setJobQueueForTests(null));

/** Сколько строк вернули записанные запросы к таблице, если повторить их от имени того же актора. */
async function rowsRead(actor: Actor, queries: { text: string; values: unknown[] }[], table: string): Promise<number> {
  const named = new RegExp(`(?:"${table}"|\\b${table}\\b)`);
  let total = 0;
  for (const query of queries.filter((q) => named.test(q.text) && /^\s*(?:select|with)\b/i.test(q.text)))
    total += await asActor(pools.app, actor, async (client) => (await client.query({ text: query.text, values: query.values })).rowCount ?? 0);
  return total;
}

test('HDK2 М14: показ статьи читает одну копию и предков раздела, а не всё пространство', async () => {
  // Пространство с множеством разделов и статей; нужная статья во вложенном разделе.
  for (let i = 0; i < 12; i++) {
    const other = await section(staff, 'help', { ru: `Соседний раздел ${i}` });
    await article(staff, { title: `Соседняя статья ${i}`, sectionId: other.sectionId });
  }
  const parent = await section(staff, 'help', { ru: 'Склад' });
  const child = await section(staff, 'help', { ru: 'Остатки' }, parent.sectionId);
  const target = await article(staff, { title: 'Как сверить остатки', sectionId: child.sectionId });

  const first = await publicArticlePage({ ref: String(target.number), locale: 'ru' });
  const to = first?.kind === 'moved' ? first.to : '';
  const ref = to.slice(to.lastIndexOf('/') + 1);
  const { result, queries } = await captureQueries(() => publicArticlePage({ ref, locale: 'ru' }));
  expect(result).toMatchObject({ kind: 'article', title: 'Как сверить остатки', crumbs: [{ name: 'Склад' }, { name: 'Остатки' }], space: { code: 'help' } });

  // Копия статьи и одна копия раздела для "Назад / Далее"; разделы и их названия только по цепочке предков.
  expect(await rowsRead(VISITOR, queries, 'hdk_published')).toBeLessThanOrEqual(3);
  expect(await rowsRead(VISITOR, queries, 'hdk_sections')).toBeLessThanOrEqual(2);
  expect(await rowsRead(VISITOR, queries, 'hdk_section_translations')).toBeLessThanOrEqual(2);
});

/** Строки таблицы, прочитанные в текущей транзакции (просмотром и по индексу): счёт только этого соединения. */
const xactRows = (table: string) => `select pg_stat_get_xact_tuples_returned('${table}'::regclass) + pg_stat_get_xact_tuples_fetched('${table}'::regclass) as n`;

test('HDK2 М21: "Популярное" отдельной справки не проходит статьи остальной базы', async () => {
  await article(staff, { title: 'Популярная статья справки' });
  // Много действующих статей вне справки: прежняя функция проходила каждую.
  const client = await pools.root.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(`insert into hdk_articles (original_locale, audience) select 'ru', 'clients' from generate_series(1, 2000)`);
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
  await pools.root.query(`analyze hdk_articles`);
  const help = (await pools.root.query(`select space_id from hdk_spaces where code = 'help'`)).rows[0].space_id as string;
  const { ids, read } = await asActor(pools.app, { type: 'system', job: 'kb.public' }, async (c) => {
    const ids = (await c.query(`select * from app.kb_public_popular($1::uuid[], true) as id`, [[help]])).rows.map((row) => row.id as string);
    return { ids, read: Number((await c.query(xactRows('hdk_articles'))).rows[0].n) };
  });
  expect(ids.length).toBeGreaterThan(0);
  // Кандидаты только из копий справки: прочитанных строк статей не больше числа её копий с запасом.
  expect(read).toBeLessThan(100);
});

test('HDK2 М24: подсказка заголовков сравнивает с хранимым сведённым заголовком, а не считает функцию по каждой строке', async () => {
  await seedBulkSolutions(2000, stubVector);
  await pools.root.query('analyze hdk_search_documents');
  const { result, queries } = await captureQueries(() => suggestTitlesAs(clientA, { prefix: 'накладная не', locale: 'ru' }));
  expect(result.length).toBeGreaterThan(0);
  expect(result.every((item) => item.title.toLowerCase().includes('накладная не'))).toBe(true);
  const titles = queries.find((q) => /hdk_search_documents/.test(q.text));
  expect(titles, 'запрос подсказки не найден').toBeTruthy();
  const plan = await planOf(clientA, titles!);
  // Функция сведения (регулярные выражения) считается только для набранного, не для заголовка каждой строки.
  expect(titles!.text).toContain('title_key');
  expect(plan, plan).not.toContain('regexp_replace');
}, 180_000);

test('HDK2 М3: смысловой список берёт ближайшие строки по индексу HNSW', async () => {
  await seedBulkSolutions(2000, stubVector);
  await pools.root.query('analyze hdk_search_documents');
  const vector = stubVector('накладная печатается пустым');
  const { result, queries } = await captureQueries(() =>
    withActor(clientA, (tx) => hybridSearchTx(tx, { text: 'накладная печатается пустым', vector, locales: ['ru'], audiences: ['clients'] })),
  );
  expect(result.length).toBeGreaterThan(0);
  const hybrid = queries.find((q) => /from hdk_search_documents v/.test(q.text));
  expect(hybrid, 'запрос смыслового списка не найден').toBeTruthy();
  // На 6 000 строках точная сортировка дешевле, и планировщик выбирает её. Проверяется форма запроса: без сортировки и
  // просмотра таблицы список берётся обходом индекса HNSW (прежний запрос без order by по расстоянию так не мог).
  const plan = await asActor(pools.app, clientA, async (c) => {
    await c.query('set local enable_seqscan = off');
    await c.query('set local enable_bitmapscan = off');
    await c.query('set local enable_sort = off');
    const rows = (await c.query({ text: `explain (costs off) ${hybrid!.text}`, values: hybrid!.values })).rows as Record<string, string>[];
    return rows.map((row) => Object.values(row)[0]).join('\n');
  });
  expect(plan, plan).toMatch(/Index Scan using hdk_search_documents_i5 on hdk_search_documents v/);
}, 180_000);

test('HDK2 М27: перестановка статьи в разделе не ставит индекс поиска и не сбрасывает разделы выше', async () => {
  const top = await section(staff, 'help', { ru: 'Верхний' });
  const place = await section(staff, 'help', { ru: 'Порядок' }, top.sectionId);
  const first = await article(staff, { title: 'Первая по порядку', sectionId: place.sectionId });
  await article(staff, { title: 'Вторая по порядку', sectionId: place.sectionId });
  await article(staff, { title: 'Третья по порядку', sectionId: place.sectionId });
  const count = async () => ({
    outbox: Number((await pools.root.query(`select count(*) as n from hdc_search_outbox where entity_kind = 'solution'`)).rows[0].n),
    articles: Number((await pools.root.query(`select count(*) as n from hdk_cdn_purges where kind = 'article'`)).rows[0].n),
    sections: Number((await pools.root.query(`select count(*) as n from hdk_cdn_purges where kind = 'section'`)).rows[0].n),
  });
  const before = await count();
  await moveArticle(staffCtx(staff.admin), { number: first.number, direction: 'down' });
  const after = await count();
  // Место в разделе в документ поиска не входит.
  expect(after.outbox - before.outbox).toBe(0);
  // Адреса двух переставленных статей ("Назад / Далее") и сам раздел, без раздела выше (прежде 4 строки разделов).
  expect(after.articles - before.articles).toBe(2);
  expect(after.sections - before.sections).toBe(2);
});

test('HDK2 М30: ночные очистки журнала поиска, просмотров, промахов и исходов идут пачками и считают строки в базе', async () => {
  const system = { type: 'system', job: 'kb.cleanup' } as const;
  const { queries } = await captureQueries(async () => {
    await cleanupSearchLog(system);
    await cleanupArticleViews(system);
    await cleanupSuggestMisses(system);
    await reconcileSearchIndex({ type: 'system', job: 'kb.reconcile' });
  });
  const deletes = queries.filter((q) => /^\s*delete from "?(hdk_search_log|hdk_article_views|hdk_suggest_misses|hdk_deflection_events)"?/i.test(q.text));
  expect(deletes.map((q) => q.text.match(/delete from "?(\w+)/i)![1]).sort()).toEqual(['hdk_article_views', 'hdk_deflection_events', 'hdk_search_log', 'hdk_suggest_misses']);
  for (const q of deletes) {
    // Пачка ограничена, идентификаторы удалённых строк в процесс не возвращаются.
    expect(q.text, q.text).toMatch(/limit/i);
    expect(q.text, q.text).not.toMatch(/returning/i);
  }
});

test('HDK2 М13: "Похожие" на странице статьи берут вектор из индекса и не зовут TEI', async () => {
  const base = createStubEmbedder();
  let embeds = 0;
  setEmbedderForTests(
    new Proxy(base, {
      get: (target, key) =>
        key === 'embed'
          ? (...args: Parameters<typeof base.embed>) => {
              embeds += 1;
              return target.embed(...args);
            }
          : Reflect.get(target, key),
    }),
  );
  try {
    const target = await article(staff, { title: 'Как закрыть кассовую смену' });
    const other = await article(staff, { title: 'Как открыть кассовую смену' });
    const INDEX = { type: 'system', job: 'kb.index' } as const;
    for (const a of [target, other]) await runIndexJob(INDEX, { articleId: a.articleId });
    embeds = 0;
    const { result, queries } = await captureQueries(() => publicSimilarKb({ number: target.number, text: 'Как закрыть кассовую смену', locale: 'ru', limit: 4 }));
    expect(embeds).toBe(0);
    expect(result.articles.map((card) => card.number)).toContain(other.number);
    expect(queries.some((q) => /hdk_search_documents/.test(q.text) && /"embedding"/.test(q.text))).toBe(true);
  } finally {
    setEmbedderForTests(null);
  }
});
