import { afterEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import { localeChain, searchSolutions } from '@/modules/hdk/api/suggest';
import { hybridSearchTx, type SearchSources } from '@/modules/hdk/core/search';
import { CLIENT_AUDIENCES, SEARCH_LIST_LIMIT } from '@/modules/hdk/pref';
import { rankHits } from '@/modules/hdk/ranking';
import { pools } from './helpers/db';
import { liveSearch, typesenseSkip } from './helpers/search';
import { seedTwoOrgs } from './isolation/fixture';

// Известные ответы трёх групп SRCH1. Номер в конце запроса отсутствует в тексте
// статьи: ни одно совпадение нельзя объяснить признаком «все слова».
const cases = [
  ['Закрыт период', 'при сохранении заказа выходит ошибка, закрыт период 12'],
  ['Накладная печатается пустым листом', 'накладная печатается пустым листом 12'],
  ['Акт сверки не загружается', 'акт сверки не загружается у контрагента 12'],
] as const;
const locales = localeChain('uz');
const base = { audiences: CLIENT_AUDIENCES, locales, vector: null };

async function article(title: string, audience: 'clients' | 'internal' = 'clients', type: 'solution' | 'ai_fragment' = 'solution') {
  const { rows: [row] } = await pools.root.query<{ article_id: string }>(
    "insert into hdk_articles (original_locale, audience, type) values ('ru', $1, $2) returning article_id", [audience, type],
  );
  const id = row!.article_id;
  const publish = async (locale: 'ru' | 'en', name: string) => {
    await pools.root.query(`
      with version as (
        insert into hdk_article_versions (article_id, locale, number, title, doc, state)
        values ($1, $2, 1, $3, '{"version":1,"blocks":[]}', 'published')
        returning article_id, version_id, locale, title, doc
      )
      insert into hdk_published (article_id, article_number, locale, version_id, audience, type, title, doc, body_text, slug, original_locale)
      select a.article_id, a.number, v.locale, v.version_id, a.audience, a.type, v.title, v.doc, 'Проверка', 'parity-' || a.number, 'ru'
      from version v join hdk_articles a using (article_id)`, [id, locale, name]);
    await pools.root.query(`
      insert into hdk_search_documents (published_id, kind, article_type, ref_id, locale, title, body_text, audience)
      select published_id, 'article', type, article_id, locale, title, body_text, audience
        from hdk_published where article_id = $1 and locale = $2`, [id, locale]);
  };
  await publish('ru', title);
  return { id, publish };
}

afterEach(() => {
  setSearchForTests(null);
  setSearchKeysForTests(null);
});

test.skipIf(typesenseSkip !== null)('пропуск в работающем индексе: клиенту возвращается только подтверждённое решение', async () => {
  const { aUser, l1 } = await seedTwoOrgs();
  await pools.root.query('delete from hdk_search_documents');
  const live = await liveSearch();
  let searches = 0;
  // Отставший индекс ещё не получил новые публикации. Отказ и переход на SQL сломают тест.
  setSearchForTests({ ...live.reader, async searchIds(...args) {
    const result = await live.reader.searchIds(...args);
    if (result.kind === 'ids' && result.results.every(r => !r.hits.length)) searches++;
    return result;
  } }, live.writer);
  setSearchKeysForTests({ client: live.keys.clientSearch, staff: live.keys.staffSearch });
  await article('Проверка реквизитов накладной поставщика');
  for (const [title, text] of cases) {
    const target = await article(title);
    await article(title, 'internal');
    const input = { text, signature: null, moduleId: null, locale: 'uz', audiences: CLIENT_AUDIENCES, listedOnly: true } as const;
    const result = await searchSolutions(aUser.actor, input);
    expect(result.items, text).toMatchObject([{ articleId: target.id, locale: 'ru', part: 0 }]);
    expect((await searchSolutions(l1.actor, input)).items).toEqual([]);
    expect((await searchSolutions(aUser.actor, { ...input, listedOnly: false })).items).toEqual([]);
  }
  expect(searches).toBe(cases.length * 3);
}, 60_000);

test('подтверждение по заголовку сохраняет ранг и часть индекса и не удваивает голос слов', async () => {
  const { aUser: { actor } } = await seedTwoOrgs();
  await pools.root.query('delete from hdk_search_documents');
  const [title, text] = cases[2];
  const target = await article(title);
  await target.publish('en', 'Account reconciliation');
  const other = await article('Настройка реквизитов контрагента');
  await pools.root.query(`
    insert into hdk_search_documents (published_id, kind, article_type, ref_id, locale, title, body_text, audience, part)
    select published_id, 'article', type, article_id, locale, title, 'Проверка у контрагента', audience, 1
      from hdk_published where article_id = $1 and locale = 'ru'`, [target.id]);
  const words = [
    { refId: other.id, locale: 'ru', part: 0, allWords: false },
    { refId: target.id, locale: 'ru', part: 1, allWords: false },
    { refId: target.id, locale: 'ru', part: 0, allWords: false },
    { refId: target.id, locale: 'en', part: 0, allWords: false },
  ] as const;
  const input = { ...base, text, words, clientSuggestion: true };
  const rank = (hits: Awaited<ReturnType<typeof hybridSearchTx>>) => rankHits(hits, { exact: null, moduleId: null, locales });
  const sources: SearchSources[] = [];
  const hits = await withActor(actor, tx => hybridSearchTx(tx, input, sources));
  expect(rank(hits)).toMatchObject([{ articleId: target.id, locale: 'ru', part: 1 }]);
  const i = hits.findIndex(h => h.articleId === target.id && h.locale === 'ru');
  expect(sources[i]).toMatchObject({ wordRank: 2, wordPart: 1, indexRank: 2, indexPart: 1, trigramRank: 1 });
  expect(hits[i]).toMatchObject({ lists: 2, allWords: false });
  expect(hits).toHaveLength(3);
  expect(hits.find(h => h.articleId === other.id)?.lists).toBe(1);
  const confident = { ...input, words: [{ ...words[0], allWords: true }] };
  expect(await withActor(actor, tx => hybridSearchTx(tx, confident))).toMatchObject([{ articleId: other.id, lists: 1 }]);
  const negative = { ...input, text: 'контрагенту нужна замена электронной подписи' };
  expect(rank(await withActor(actor, tx => hybridSearchTx(tx, negative)))).toEqual([]);
  await pools.root.query('delete from hdk_published where article_id = $1', [target.id]);
  expect(rank(await withActor(actor, tx => hybridSearchTx(tx, input)))).toEqual([]);
});

test('скрытые виды не занимают первые 20 мест, дополнение сохраняет уникальные ранги и исходные ID', async () => {
  const { aUser: { actor } } = await seedTwoOrgs();
  await pools.root.query('delete from hdk_search_documents');
  const [title, text] = cases[1];
  const words: { refId: string; locale: 'ru'; part: number; allWords: boolean }[] = [];
  for (let i = 0; i < SEARCH_LIST_LIMIT; i++) {
    await article(text, 'clients', 'ai_fragment');
    const item = await article('Проверка адреса склада');
    words.push({ refId: item.id, locale: 'ru' as const, part: 0, allWords: false });
  }
  const target = await article(title);
  const input = { ...base, text, clientSuggestion: true };
  expect(await withActor(actor, tx => hybridSearchTx(tx, input))).toMatchObject([{ articleId: target.id, lists: 2 }]);
  for (const count of [2, SEARCH_LIST_LIMIT]) {
    const indexed = words.slice(0, count);
    const sources: SearchSources[] = [];
    const hits = await withActor(actor, tx => hybridSearchTx(tx, { ...input, words: indexed }, sources));
    const position = Math.min(count + 1, SEARCH_LIST_LIMIT);
    expect(hits).toHaveLength(count + 1);
    const ranks = sources.flatMap(s => s.wordRank === null ? [] : [s.wordRank]);
    expect(ranks.sort((a, b) => a - b)).toEqual(Array.from({ length: position }, (_, i) => i + 1));
    expect(sources[hits.findIndex(h => h.articleId === target.id)]).toMatchObject({
      wordRank: position, trigramRank: 1, indexRank: null, indexPart: null,
    });
    for (const [j, word] of indexed.entries()) {
      const i = hits.findIndex(h => h.articleId === word.refId);
      const displaced = j + 1 === SEARCH_LIST_LIMIT;
      expect(sources[i]).toMatchObject({ indexRank: j + 1, indexPart: 0, wordRank: displaced ? null : j + 1 });
      expect(hits[i]?.lists).toBe(displaced ? 0 : 1);
      if (displaced) expect(hits[i]?.rrf).toBe(0);
    }
  }
});
