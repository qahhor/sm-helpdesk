import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { createStubSearch, runSearchSync, setSearchForTests, setSearchKeysForTests, type StubSearch } from '@/modules/hdc/api';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { askQuestion, findAnswerParts } from '@/modules/hdk/api/answer';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { searchKb, suggestTitles } from '@/modules/hdk/api/kb-search';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { hybridSearchTx } from '@/modules/hdk/core/search';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { registerSearch } from '@/worker/search';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools, system } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Поиск по справке на узбекском в любой записи (план IMP1, решения 3-5; решение 0325). Статьи справки написаны латиницей
// новой записи (õ, ğ, ş, ç, решение 0295), клиенты спрашивают кириллицей, старой латиницей (o', g', sh, ch) или новой.
// Каждая запись находит ту же статью: списки SQL (app.hdk_search_text, миграция 0305), поиск по справке, части для
// ответа AI, вопрос askQuestion и подсказки заголовков; путь слов из Typesense проверяется заглушкой со свёрткой
// foldText (живой Typesense: tests/integration/search-languages.test.ts).

registerSearch();
const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let client: ClientActor;
let moduleId: string;
let serial = 0;
const newId = () => `kuz${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  setAiClientForTests(new StubAiClient());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Hisobot"}') returning module_id`, [`kuz-${Date.now()}-${Math.random()}`])).rows[0]
    .module_id as string;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hdc_search_outbox`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'kb.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]'::jsonb), ('kb.answer_enabled', 'true'::jsonb)`);
  client = (await clientCtx(f.aUser)).actor;
});
afterEach(() => {
  setJobQueueForTests(null);
  setEmbedderForTests(null);
  setSearchForTests(null);
  setSearchKeysForTests(null);
  setAiClientForTests();
});

async function article(locale: 'uz' | 'ru', title: string, texts: string[]) {
  const doc = { version: 1 as const, blocks: [p(texts[0]!), ...texts.slice(1).map(step)] };
  const created = await createDraftArticle(staffCtx(f.l1), { summary: title, locale, title, audience: 'clients', moduleId, doc });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale, versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: true });
  expect(outcome.status, JSON.stringify(outcome)).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  return created;
}

/** Статьи справки в новой записи и русская рядом: у каждого запроса одна правильная. */
async function seed() {
  const report = await article('uz', 'Hisobotni õçiriş', ['Hisobotni õçiriş uçun yordam: kerakli hisobotni tanlang.', 'Hisobotlar bõlimini oching.', "Õçiriş tugmasini bosing va tasdiqlang."]);
  const delivery = await article('uz', 'Buyurtma yetkazib berilmadi', ['Buyurtma yetkazib berilmasa, ombor qoldiğini tekshiring.', 'Buyurtmalar bõlimini oching.', 'Yetkaziş sanasini õzgartiring.']);
  const invoice = await article('ru', 'Накладная не печатается', ['Накладная печатается из карточки заказа.', 'Откройте заказ.', 'Нажмите "Печать".']);
  return { report, delivery, invoice };
}

/** Один вопрос в трёх записях: кириллица, старая латиница, новая латиница. */
const REPORT_QUERIES = ['ҳисоботни ўчириш', "hisobotni o'chirish", 'hisobotni oʻchirish', 'hisobotni õçiriş', 'Ҳисоботни ўчириш учун ёрдам'];
const DELIVERY_QUERIES = ['буюртма етказиб берилмади', 'Буюртма Етказиб берилмади', 'buyurtma yetkazib berilmadi'];

test('списки SQL: кириллица, старая и новая латиница находят статью в новой записи по словам и по заголовку', async () => {
  const { report, delivery } = await seed();
  for (const [articleId, queries] of [
    [report.articleId, REPORT_QUERIES],
    [delivery.articleId, DELIVERY_QUERIES],
  ] as const)
    for (const text of queries) {
      // Без вектора: находят только полнотекстовый и триграммный списки.
      const hits = await withActor(client, (tx) => hybridSearchTx(tx, { text, vector: null, locales: ['uz', 'ru', 'en'], audiences: ['public', 'clients'] }));
      const hit = hits.find((h) => h.articleId === articleId);
      expect(hit, text).toBeDefined();
      // Оба списка: слова и заголовок.
      expect(hit!.lists, text).toBe(2);
      expect(hits.filter((h) => h.articleId !== articleId && h.lists === 2), text).toEqual([]);
    }
});

test('поиск по справке, части для ответа AI и вопрос: одна статья для любой записи', async () => {
  const { report, delivery } = await seed();
  for (const [number, articleId, queries] of [
    [report.number, report.articleId, REPORT_QUERIES],
    [delivery.number, delivery.articleId, DELIVERY_QUERIES],
  ] as const)
    for (const text of queries) {
      const found = await searchKb(client, { text, locale: 'uz' });
      expect(found.articles[0]?.number, text).toBe(number);
      const parts = await findAnswerParts(client, { text, locale: 'uz' });
      expect(parts.parts.map((part) => part.articleId), text).toContain(articleId);
    }
  // Вопрос клиента кириллицей уходит в ответ AI со статьёй в новой записи.
  const asked = await askQuestion(client, { question: 'Ҳисоботни қандай ўчириш мумкин? Ҳисоботни ўчириш керак', locale: 'uz' });
  expect(asked.status).toBe('pending');
  if (asked.status !== 'pending') return;
  const row = (await pools.root.query(`select offered from hdk_answers where answer_id = $1`, [asked.answerId])).rows[0] as { offered: { articleId: string }[] };
  expect(row.offered.map((o) => o.articleId)).toContain(report.articleId);
});

test('вектор запроса: узбекская кириллица уходит в векторизацию латиницей новой записи', async () => {
  await seed();
  const seen: string[] = [];
  const base = createStubEmbedder();
  setEmbedderForTests({ ...base, embed: async (texts, opts) => (seen.push(...texts), base.embed(texts, opts)) });
  await searchKb(client, { text: 'ҳисоботни ўчириш', locale: 'uz' });
  expect(seen).toEqual(['hisobotni õçiriş']);
  seen.length = 0;
  await searchKb(client, { text: 'накладная не печатается', locale: 'ru' });
  expect(seen).toEqual(['накладная не печатается']);
});

test('подсказки заголовков: набранное кириллицей, старой и новой латиницей находит заголовок в новой записи', async () => {
  const { report, delivery, invoice } = await seed();
  const titles = async (prefix: string, locale: 'uz' | 'ru' = 'uz') => (await suggestTitles(client, { prefix, locale })).map((s) => s.number);
  for (const prefix of ['ҳисоботни ўч', 'Ҳисоб', "hisobotni o'ch", 'hisobotni oʻch', 'hisobotni õç', 'ÕÇIR']) expect(await titles(prefix), prefix).toEqual([report.number]);
  for (const prefix of ['етказ', 'yetkaz', 'буюртма ет']) expect(await titles(prefix), prefix).toEqual([delivery.number]);
  // Русский заголовок находится как раньше, без учёта регистра.
  expect(await titles('накладн', 'ru')).toEqual([invoice.number]);
  expect(await titles('НАКЛАДНАЯ', 'ru')).toEqual([invoice.number]);
  // Знаки шаблона LIKE в набранном остаются обычными знаками.
  expect(await titles('%_', 'ru')).toEqual([]);
});

test('слова из Typesense (заглушка со свёрткой foldText): любая запись находит статью в новой записи', async () => {
  const { report, delivery } = await seed();
  const stub: StubSearch = createStubSearch();
  await runSearchSync(system, stub);
  setSearchForTests(stub);
  setSearchKeysForTests({ client: 'stub-client-search-key', staff: 'stub-staff-search-key' });
  const before = stub.calls;
  for (const [number, queries] of [
    [report.number, REPORT_QUERIES],
    [delivery.number, DELIVERY_QUERIES],
  ] as const)
    for (const text of queries) expect((await searchKb(client, { text, locale: 'uz' })).articles[0]?.number, text).toBe(number);
  expect(stub.calls, 'путь Typesense вызывался').toBeGreaterThan(before);
});
