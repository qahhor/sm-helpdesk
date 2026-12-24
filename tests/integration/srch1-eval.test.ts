import { randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import * as templates from '@/modules/hda/api/code-match';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { searchSolutions, selectClientSuggestions, suggestForClient, suggestForWidget } from '@/modules/hdk/api/suggest';
import * as words from '@/modules/hdk/core/word-search';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { signatureFromText } from '@/modules/hdk/signature';
import { captureQueries } from './helpers/bulk';
import { pools } from './helpers/db';
import { article as publishArticle, readerStaff } from './helpers/kb-reader';
import { seedTwoOrgs } from './isolation/fixture';

afterEach(() => {
  vi.restoreAllMocks();
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

async function article(title: string, audience = 'clients', type = 'solution', locale = 'ru') {
  const { rows } = await pools.root.query<{ ref_id: string }>(`
    with article as (
      insert into hdk_articles (original_locale, audience, type) values ($4, $2, $3)
      returning article_id, number, audience, type
    ), version as (
      insert into hdk_article_versions (article_id, locale, number, title, doc, state)
      select article_id, $4, 1, $1, '{"version":1,"blocks":[]}', 'published' from article
      returning article_id, version_id, title, doc
    ), published as (
      insert into hdk_published (article_id, article_number, locale, version_id, audience, type, title, doc, body_text, slug, original_locale)
      select article_id, a.number, $4, v.version_id, a.audience, a.type, v.title, v.doc, 'Проверка', 'eval-' || a.number, $4
        from article a join version v using (article_id)
      returning published_id, type, article_id, title, body_text, audience
    )
    insert into hdk_search_documents (published_id, kind, article_type, ref_id, locale, title, body_text, audience)
    select published_id, 'article', type, article_id, $4, title, body_text, audience from published
    returning ref_id`, [title, audience, type, locale]);
  return rows[0]!.ref_id;
}

test.each([
  ['ru', 'Счёт не оплачен', 'Счёт оплачен'],
  ['ru', 'Счёт оплачен', 'Счёт не оплачен'],
  ['en', 'Invoice not posted', 'Invoice posted'],
  ['en', 'Invoice posted', 'Invoice not posted'],
  ['ru', 'Платёж 0037', 'Платёж 37'],
] as const)('портал и виджет предпочитают точный заголовок при поиске %s «%s»', async (locale, title, near) => {
  const { aUser: ctx } = await seedTwoOrgs();
  setEmbedderForTests(createStubEmbedder());
  const index = vi.spyOn(words, 'typesenseWords');
  for (const titles of [[near, title], [title, near]]) {
    await pools.root.query('delete from hdk_search_documents');
    const weak = [];
    for (const name of titles) {
      const refId = await article(name, 'clients', 'solution', locale);
      weak.push({ refId, locale, part: 0, allWords: false });
    }
    for (const candidates of [null, weak]) {
      index.mockResolvedValue(candidates);
      for (const suggest of [suggestForClient, suggestForWidget]) {
        const { items, limited } = await suggest(ctx, { text: title.toLowerCase(), locale, sessionId: randomUUID() });
        expect(limited).toBe(false);
        expect(items[0]?.title).toBe(title);
      }
    }
  }
});

test('оценка повторяет порядок портала и виджета, исключает фрагмент и не записывает исходы и встречи', async () => {
  const { aUser: ctx } = await seedTwoOrgs();
  await pools.root.query('delete from hdk_search_documents');
  setEmbedderForTests(createStubEmbedder());
  const title = 'Накладная печатается пустым листом';
  const text = title + ' 12';
  for (let i = 0; i < 20; i++) await article(text, 'clients', 'ai_fragment');
  // Публичная копия требует согласования. Общий помощник проводит её через
  // API Справки. Как у остальных участников контроля, в индексе только слова.
  setJobQueueForTests(new MemoryJobQueue());
  const { articleId: target } = await publishArticle(await readerStaff(), { title });
  await pools.root.query(`insert into hdk_search_documents (published_id, kind, article_type, ref_id, locale, title, body_text, audience)
    select published_id, 'article', type, article_id, locale, title, body_text, audience
    from hdk_published where article_id = $1`, [target]);
  const hidden = await article(title, 'clients', 'ai_fragment');
  const other = await article('Правила заполнения реквизитов');
  const input = { text, moduleId: null, locale: 'uz' } as const;
  const index = vi.spyOn(words, 'typesenseWords').mockImplementation(async (_actor, _kind, _text, _locales, options) =>
    options?.listedOnly ? [{ refId: other, locale: 'ru', part: 0, allWords: false }]
      : [{ refId: hidden, locale: 'ru', part: 0, allWords: true }]);
  const legacy = await searchSolutions(ctx.actor, { ...input, signature: signatureFromText(text), audiences: ['clients'] }, 'preview');
  expect(legacy.items.map(item => item.articleId)).toEqual([hidden]);
  const evaluate = async () => {
    const { result, queries } = await captureQueries(() => selectClientSuggestions(ctx.actor, input));
    expect(queries.filter(q => /\b(insert into|update|delete from)\b/i.test(q.text))).toEqual([]);
    const selected = result!.items;
    for (const suggest of [suggestForClient, suggestForWidget]) {
      const live = await suggest(ctx, { ...input, sessionId: randomUUID() });
      expect(live.limited).toBe(false);
      expect(live.items).toEqual(selected.map(({ number, slug, title, exact, orgCount }) => ({ number, slug, title, exact, orgCount })));
    }
    return selected;
  };
  expect(await evaluate()).toMatchObject([{ articleId: target, locale: 'ru', part: 0, exact: false }]);
  // Только утверждённый шаблон даёт точное совпадение. При нём дополнение SQL отключено.
  const signature = randomUUID().replaceAll('-', '');
  vi.spyOn(templates, 'codeTemplateSignature').mockResolvedValue(signature);
  await pools.root.query('insert into hdk_error_signatures (signature, article_id) values ($1, $2)', [signature, other]);
  index.mockResolvedValue([{ refId: target, locale: 'ru', part: 0, allWords: true }]);
  expect(await evaluate()).toMatchObject([{ articleId: other, exact: true }, { articleId: target, exact: false }]);
  // При недоступном индексе все места обоих словесных списков могли занять
  // точные по тексту скрытые фрагменты. Сигнатура не отменяет отбор вида статьи.
  index.mockResolvedValue(null);
  expect(await evaluate()).toMatchObject([{ articleId: other, exact: true }, { articleId: target, exact: false }]);
  index.mockResolvedValue([{ refId: target, locale: 'ru', part: 0, allWords: true }]);
  await pools.root.query('update hdk_error_signatures set article_id = $1 where signature = $2', [hidden, signature]);
  expect(await evaluate()).toMatchObject([{ articleId: target, exact: false }]);
});
