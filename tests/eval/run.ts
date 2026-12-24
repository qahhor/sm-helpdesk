import { vi } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { solutionDocId } from '@/modules/hdk/api/search-docs';
import { searchSolutions, selectClientSuggestions } from '@/modules/hdk/api/suggest';
import * as search from '@/modules/hdk/core/search';
import { embeddingText } from '@/modules/hdk/core/search-index';
import { getEmbedder, type EmbeddingProvider } from '@/modules/hdk/embeddings';
import { embeddingQueryText } from '@/modules/hdk/embeddings/query-text';
import { CLIENT_AUDIENCES } from '@/modules/hdk/pref';
import { signatureFromText } from '@/modules/hdk/signature';
import { clientCtx, staffCtx, staffWithRole } from '../integration/helpers/auth';
import { pools } from '../integration/helpers/db';
import { seedTwoOrgs } from '../integration/isolation/fixture';
import { liveSearch } from '../integration/helpers/search';
import { getSearchReader, runSearchSync } from '@/modules/hdc/api';
import { createPostgresReader } from '@/modules/hdc/search/postgres';
import { setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import { registerSearch } from '@/worker/search';
import { formatRelevance } from './relevance';
import { type EvalCase, type EvalCoverage, formatReport, readEvalSet, scoreEval } from './score';
import { confirmModel } from './tei';
import { type VectorRow, verifyCorpus, verifyVectors } from './vectors';

// Прогон проверочного набора поиска (ТЗ 15.4; план M5, задача 11) по настоящей базе: решения набора публикуются
// обычным путём (черновик, публикация, задача индекса), каждый запрос идёт через ту же функцию поиска, что подсказка
// клиента (selectClientSuggestions без записи показов и встреч ошибок). База: контейнер
// testcontainers из настройки интеграционных тестов, поэтому прогон начинается с пустой базы. Векторы: тот же выбор,
// что у портала (EMBEDDINGS, по умолчанию заглушка).

export const EVAL_DIR = 'tests/eval/search';
const SYSTEM: SystemActor = { type: 'system', job: 'kb.index' };

/** Сохраняем ответы embed в памяти до общей сверки корпуса или сверки отдельного запроса. */
function traceVectors(provider: EmbeddingProvider, revision: string | null) {
  const corpus = new Map<string, VectorRow>();
  const embed = provider.embed.bind(provider);
  const rows: VectorRow[] = [];
  const spy = vi.spyOn(provider, 'embed').mockImplementation(async (texts, opts) => {
    const vectors = await embed(texts, opts);
    if (vectors.length !== texts.length) throw new Error('Неполный ответ TEI');
    texts.forEach((text, i) => rows.push({ text, vector: [...vectors[i]!] }));
    return vectors;
  });
  const proof = { parts: 0, documentCalls: 0, queryCalls: 0 };
  const clear = () => { rows.length = 0; spy.mockClear(); };
  return {
    proof,
    revision,
    restore: () => spy.mockRestore(),
    async confirm() {
      if (revision && await confirmModel(provider) !== revision) throw new Error('За время проверки сменилась модель TEI');
    },
    document(articleId: string, locale: string, embedded: number) {
      // В шаблоне нет заголовков разделов, поэтому у каждого решения ровно одна часть.
      const id = solutionDocId(articleId, locale, 0);
      if (embedded !== 1 || rows.length !== 1 || corpus.has(id)) throw new Error('Не все части получили вектор');
      corpus.set(id, rows[0]!);
      proof.documentCalls += spy.mock.calls.length;
      clear();
    },
    async checkCorpus() {
      const parts = await pools.root.query<{ ref_id: string; locale: string; part: number; title: string; bodyText: string; embedding: string | null }>(
        `select ref_id, locale, part, title, body_text as "bodyText", embedding::text as embedding
           from hdk_search_documents where kind = 'article'`);
      verifyCorpus(corpus, parts.rows.map(row => ({
        id: solutionDocId(row.ref_id, row.locale, row.part),
        text: embeddingText(row),
        vector: row.embedding === null ? null : JSON.parse(row.embedding),
      })));
      proof.parts = corpus.size;
      corpus.clear();
    },
    query(text: string, vector: readonly number[] | null | undefined) {
      if (vector === undefined) {
        if (spy.mock.calls.length) throw new Error('Лишний вызов TEI');
        return;
      }
      verifyVectors([{ text: embeddingQueryText(text), vector }], rows);
      proof.queryCalls += spy.mock.calls.length;
      clear();
    },
  };
}

/**
 * typesense: слова подсказки из настоящего Typesense (план W6, задача 6): индекс строится тем же search.sync, что у
 * фонового процесса. Без контейнера (TYPESENSE_TEST_URL) прогон с этим ключом невозможен и бросает.
 */
export function prepareSearchEval(dir: string, strict: boolean) {
  const set = readEvalSet(dir, strict);
  return async (typesense: boolean) => {
    const provider = getEmbedder();
    const trace = traceVectors(provider, strict ? await confirmModel(provider) : null);
    let stage = 'публикация и векторы документов';
    try {
      return await evaluate(set, typesense, trace, next => { stage = next; });
    } catch (error) {
      if (!strict) throw error;
      throw new Error(`Приёмка прервана, этап: ${stage}`);
    } finally {
      trace.restore();
    }
  };
}

export async function runSearchEval(dir: string = EVAL_DIR, opts: { typesense?: boolean; strict?: boolean } = {}) {
  return prepareSearchEval(dir, !!opts.strict)(!!opts.typesense);
}

async function evaluate(set: ReturnType<typeof readEvalSet>, typesense: boolean, trace: ReturnType<typeof traceVectors>, stage: (name: string) => void) {
  const f = await seedTwoOrgs();
  await pools.root.query(`delete from hdk_search_documents`);
  // Панель готовности публикации требует модуль (UX-W-07).
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Проверочный набор"}') returning module_id`, [`eval-${Date.now()}`])).rows[0].module_id as string;
  const writer = staffCtx(await staffWithRole('agent_l1'));
  const publisher = staffCtx(await staffWithRole('agent_l2'));
  let serial = 0;
  const id = () => `ev${String(++serial).padStart(10, '0')}`;
  const paragraph = (text: string) => ({ type: 'paragraph' as const, attrs: { id: id() }, content: [{ type: 'text' as const, text }] });
  const refOf = new Map<string, string>();
  for (const s of set.solutions) {
    const doc = { version: 1 as const, blocks: [paragraph(s.what), ...s.steps.map((text) => ({ type: 'step' as const, attrs: { id: id() }, content: [paragraph(text)] }))] };
    // "Коротко" обязательно при публикации (решение 0209): в проверочном наборе это заголовок решения.
    const created = await createDraftArticle(writer, { locale: s.locale, title: s.title, audience: 'clients', moduleId, doc, summary: s.title });
    const state = await solutionEditorState(writer, { number: created.number });
    if (!state) throw new Error(`Решение ${s.ref} не создано`);
    const outcome = await publishSolution(publisher, { number: created.number, locale: s.locale, versionId: state.current.versionId, revision: state.current.revision, confirmFindings: true });
    if (outcome.status !== 'published') throw new Error(`Решение ${s.ref} не опубликовано: ${outcome.status}`);
    const indexed = await runIndexJob(SYSTEM, { articleId: created.articleId });
    if (!indexed.indexed || !indexed.embedded) throw new Error('Решение не получило поисковый документ с вектором');
    trace.document(created.articleId, s.locale, indexed.embedded);
    refOf.set(created.articleId, s.ref);
  }
  const client = (await clientCtx(f.aUser)).actor;
  // Смотрим фактические входы ранжирования. При отказе Typesense свойство words
  // отсутствует, при успешном пустом ответе это пустой массив.
  const sources: search.SearchSources[] = [];
  const read = search.hybridSearchTx;
  const hybrid = vi.spyOn(search, 'hybridSearchTx').mockImplementation((tx, input) => read(tx, input, sources));
  try {
    stage('подключение поиска и сверка индекса');
    if (typesense) {
      registerSearch();
      const live = await liveSearch();
      setSearchForTests(live.reader, live.writer);
      setSearchKeysForTests({ client: live.keys.clientSearch, staff: live.keys.staffSearch });
      const sync = await runSearchSync(SYSTEM, live.writer);
      if (sync.failed || sync.dropped) throw new Error('Ошибка записи индекса Typesense');
      const docs = await live.writer.exportDocs('solutions');
      const parts = await pools.root.query<{ ref_id: string; locale: string; part: number }>(
        "select ref_id, locale, part from hdk_search_documents where kind = 'article'",
      );
      if (parts.rows.some(row => !docs.has(solutionDocId(row.ref_id, row.locale, row.part)))) throw new Error('Неполный индекс Typesense');
    } else {
      setSearchForTests(createPostgresReader());
    }
    const provider = getSearchReader().name;
    if (provider === 'stub' || (provider === 'typesense') !== typesense) throw new Error('Подключён другой поставщик поиска');
    stage('сверка версии TEI после индексации');
    await trace.confirm();
    stage('сверка всех частей и векторов корпуса перед поиском');
    await trace.checkCorpus();
    const measure = async (legacy: boolean) => {
      const cases: EvalCase[] = [];
      const coverage: EvalCoverage = { provider, embedder: getEmbedder().name, model: trace.revision ? 'BAAI/bge-m3' : null, eligible: 0, hybrid: 0, indexed: 0 };
      const path = { client: 0, exact: 0, checked: 0, supplemented: 0, added: 0 };
      const start = trace.proof.queryCalls;
      stage(legacy ? 'сравнение с прежней оценкой' : 'клиентский поиск и векторы запросов');
      for (const query of set.queries) {
        hybrid.mockClear();
        sources.length = 0;
        const params = { text: query.query, moduleId: null, locale: query.locale };
        const result = legacy
          ? await searchSolutions(client, { ...params, signature: signatureFromText(query.query), audiences: ['clients'] }, 'preview')
          : await selectClientSuggestions(client, params);
        if (!result) throw new Error('Запрос не принят клиентским отбором');
        const input = hybrid.mock.calls[0]?.[1];
        const eligible = (query.query.match(/[\p{L}\p{N}]{2,}/gu)?.length ?? 0) >= 2;
        if (hybrid.mock.calls.length !== Number(eligible)) throw new Error('Фактический запуск гибридного поиска расходится с FR-SOL-09');
        trace.query(query.query, input?.vector);
        if (input) {
          const exact = !!result.items[0]?.exact;
          if (!legacy && (input.audiences !== CLIENT_AUDIENCES || !input.listedOnly || input.clientSuggestion !== !exact))
            throw new Error('Фактический путь не соответствует клиентской подсказке');
          coverage.eligible++;
          if (input.vector && result.mode === 'hybrid') coverage.hybrid++;
          if (input.words !== undefined) coverage.indexed++;
          if (exact) path.exact++;
          if (input.clientSuggestion) path.client++;
          // В этой ветви заголовок даёт голос только паре из дополнения SQL.
          // При пустой выдаче дополнение тоже проверялось, но подтверждения не нашлось.
          if (input.clientSuggestion && input.words !== undefined) {
            const confirmed = sources.some(s => s.trigramRank !== null);
            if (confirmed || !result.items.length) path.checked++;
            if (confirmed) path.supplemented++;
            if (sources.some(s => s.indexRank === null && s.wordRank !== null)) path.added++;
          }
        }
        cases.push({ query, shown: result.items.map(item => refOf.get(item.articleId) ?? `#${item.number}`) });
      }
      const report = scoreEval(cases);
      const lines = [legacy ? 'Прежняя оценка (clients, все виды, сигнатура из текста), вне зачёта.'
        : 'Клиентский отбор портала и виджета (public, clients, только видимые виды, сигнатура с шаблонами).'];
      lines.push(...formatReport(report, { embedder: coverage.embedder, solutions: set.solutions.length, queries: set.queries.length, aggregateOnly: !!trace.revision }));
      lines.push(...formatRelevance(cases));
      const { parts, documentCalls } = trace.proof;
      const queryCalls = trace.proof.queryCalls - start;
      if (trace.revision) {
        stage('сверка версии TEI после поиска');
        await trace.confirm();
        coverage.proof = { parts, documentCalls, queryCalls, revision: trace.revision };
        lines.push(`BGE-M3, версия весов для документов и запросов: ${trace.revision}.`);
      }
      lines.push(`Размерность 1024. Части с вектором ${parts}/${set.solutions.length}. Вызовы embed для документов ${documentCalls}, запросов ${queryCalls}. Только сигнатура (FR-SOL-09): ${cases.length - coverage.eligible}.`);
      lines.push(`Поиск: ${provider}, с вектором ${coverage.hybrid}/${coverage.eligible}, со словами Typesense ${coverage.indexed}/${coverage.eligible}.`);
      lines.push(`Среди гибридных запросов точных совпадений ${path.exact}, клиентских проверок без точной сигнатуры ${path.client}. Дополнение SQL применено в ${path.checked} запросах, подтвердило совпадение в ${path.supplemented}, добавило перевод в ${path.added}.`);
      return { report, cases, lines, coverage, path };
    };
    const current = await measure(false);
    const legacy = await measure(true);
    return { ...current, legacy };
  } finally {
    hybrid.mockRestore();
    setSearchForTests(null);
    setSearchKeysForTests(null);
  }
}
