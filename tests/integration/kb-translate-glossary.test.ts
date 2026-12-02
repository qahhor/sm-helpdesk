import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient, type StubCall } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { runTranslationJob } from '@/modules/hdk/api/ai-jobs';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { requestMachineTranslation, translationView } from '@/modules/hdk/api/translations';
import type { GlossaryTerm } from '@/modules/hdk/glossary-match';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Глоссарий во входе перевода (веха K5, поток А, задача 4; KB-40, SK3 шаг 2; решение 6 плана K5, решение владельца
// 0245): по телу запроса заглушки в модель уходят только найденные термины пары языков и запрещённые варианты языка
// перевода; "Коротко", адреса ссылок и пояснения глоссария не уходят. Перевод без термина даёт предупреждение у блока.
// Таблицу глоссария пишет поток Б: тест передаёт термины источником-параметром (посев).

const SYSTEM: SystemActor = { type: 'system', job: 'kb.translate' };
let f: Fixture;
let stub: StubAiClient;
let moduleId: string;

const SEED: GlossaryTerm[] = [
  { termId: 't-order', terms: { ru: 'заказ', uz: 'buyurtma', en: 'order' }, allowed: {}, forbidden: { ru: ['заявка'], uz: ['zakaz'] }, note: 'Пояснение для сотрудников: не путать с заявкой' },
  { termId: 't-cash', terms: { ru: 'касса', uz: 'kassa', en: 'cash desk' }, allowed: {}, forbidden: {}, note: null },
];
const seed = async () => SEED;

const p = (id: string, ...content: object[]) => ({ type: 'paragraph' as const, attrs: { id }, content });
const t = (text: string, marks?: object[]) => ({ type: 'text' as const, text, ...(marks ? { marks } : {}) });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, t(text))] });
const ORIGINAL = {
  version: 1 as const,
  blocks: [
    p('pwhat00001', t('Заказ не проводится, смотрите '), t('инструкцию', [{ type: 'link', attrs: { href: 'https://docs.smartup.uz/orders' } }])),
    step('step000001', 'Откройте заказ'),
    step('step000002', 'Нажмите «Провести»'),
  ],
};

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  stub = new StubAiClient();
  setAiClientForTests(stub);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('tg-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code in ('kb.allowed_domains', 'ai.daily_limit')`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setAiClientForTests();
});

async function published() {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Коротко про проведение без кассы.', locale: 'ru', title: 'Заказ не проводится', audience: 'clients', moduleId, doc: ORIGINAL });
  const ru = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  expect((await publishSolution(l2, { number: created.number, locale: 'ru', versionId: ru!.current.versionId, revision: ru!.current.revision, confirmFindings: false })).status).toBe('published');
  return created;
}

/** Ответ модели: каждый кусок с пометкой языка; replace заменяет слова. */
const answer = (replace: (text: string) => string) => (call: StubCall) => ({
  segments: [...call.data.matchAll(/<segment id="([^"]+)">([\s\S]*?)<\/segment>/g)].map((m) => ({ id: m[1], text: replace(m[2]!) })),
});

test('во вход перевода уходят найденные термины пары языков и запрещённые варианты; "Коротко", адреса ссылок и пояснения нет', async () => {
  const a = await published();
  stub.respond = answer((text) => text.replace(/[Зз]аказ/g, 'buyurtma'));
  await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  await runTranslationJob(SYSTEM, { articleId: a.articleId, locale: 'uz' }, undefined, seed);
  expect(stub.calls).toHaveLength(1);
  const { data, system } = stub.calls[0]!;
  expect(data).toContain('<glossary>');
  expect(data).toContain('<term from="заказ" to="buyurtma"/>');
  expect(data).toContain('<avoid>zakaz</avoid>');
  // "касса" есть только в "Коротко", а оно в модель не уходит: термина нет.
  expect(data).not.toContain('kassa');
  expect(data).not.toContain('Коротко');
  expect(data).not.toContain('docs.smartup.uz');
  expect(data).not.toContain('Пояснение');
  expect(system).toContain('<glossary>');
  // Перевод по глоссарию: предупреждений нет.
  const view = await translationView(staffCtx(f.l1), { number: a.number, locale: 'uz' }, seed);
  expect(view.rows.flatMap((row) => row.glossary)).toEqual([]);
});

test('перевод без термина языка перевода даёт предупреждение у блока, публикацию оно не закрывает', async () => {
  const a = await published();
  // Модель оставила запрещённый вариант во втором шаге.
  stub.respond = answer((text) => (text === 'Откройте заказ' ? 'Zakazni oching' : text.replace(/[Зз]аказ/g, 'buyurtma')));
  await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  await runTranslationJob(SYSTEM, { articleId: a.articleId, locale: 'uz' }, undefined, seed);
  const view = await translationView(staffCtx(f.l1), { number: a.number, locale: 'uz' }, seed);
  expect(view.rows.filter((row) => row.glossary.length > 0).map((row) => [row.blockId, row.glossary])).toEqual([['step000001', [{ termId: 't-order', from: 'заказ', to: 'buyurtma' }]]]);
  const uz = await solutionEditorState(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  expect(uz!.review.readiness.blocked).toBe(false);
});

test('без найденных терминов тега глоссария во входе нет', async () => {
  const a = await published();
  await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'en' });
  await runTranslationJob(SYSTEM, { articleId: a.articleId, locale: 'en' }, undefined, async () => [SEED[1]!]);
  expect(stub.calls[0]!.data).not.toContain('<glossary>');
  // Источник по умолчанию (до слияния потока Б): глоссарий пуст.
  await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  await runTranslationJob(SYSTEM, { articleId: a.articleId, locale: 'uz' });
  expect(stub.calls[1]!.data).not.toContain('<glossary>');
});

test('по умолчанию термины берутся из таблицы hdk_glossary_terms: пара языков без пояснения во входе, предупреждение у блока', async () => {
  await pools.root.query(`delete from hdk_glossary_terms`);
  await pools.root.query(
    `insert into hdk_glossary_terms (terms, forbidden, note) values
       ('{"ru": "заказ", "uz": "buyurtma", "en": "order"}', '{"uz": ["zakaz"]}', 'Пояснение из таблицы: не путать с заявкой'),
       ('{"ru": "проведение"}', '{}', null)`,
  );
  const a = await published();
  stub.respond = answer((text) => (text === 'Откройте заказ' ? 'Zakazni oching' : text.replace(/[Зз]аказ/g, 'buyurtma')));
  await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  await runTranslationJob(SYSTEM, { articleId: a.articleId, locale: 'uz' });
  const { data } = stub.calls[0]!;
  expect(data).toContain('<term from="заказ" to="buyurtma"/>');
  expect(data).toContain('<avoid>zakaz</avoid>');
  expect(data).not.toContain('Пояснение');
  expect(data).not.toContain('order');
  const view = await translationView(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  expect(view.rows.filter((row) => row.glossary.length > 0).map((row) => [row.blockId, row.glossary.map((hit) => hit.to)])).toEqual([['step000001', ['buyurtma']]]);
});
