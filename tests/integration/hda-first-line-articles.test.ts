import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import { runFirstLine } from '@/modules/hda/first-line/run';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { assistantSolution } from '@/modules/hdk/api/assistant';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import type { ArticleType } from '@/modules/hdk/pref';
import { createTicket } from '@/modules/hdt/api';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { withPublicAudience } from './isolation/seed-everything';

// Статьи как источник первой линии (веха K4, поток Г, задача 9; KB-32, K-T11; раздел "Что уходит в модель" плана K4,
// решение владельца 0229, п. 1). Помощник ищет части опубликованных статей любого вида с аудиторией public и clients
// от имени автора обращения; во вход модели идёт текст найденной части, а не начало статьи; клиенту показывается
// только текст копии hdk_published. Статья "только через сотрудника" не попадает во вход модели ни под каким видом.

const SYSTEM: SystemActor = { type: 'system', job: 'ai.first_line' };
const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let stub: StubAiClient;
let moduleId: string;
let serial = 0;
const newId = () => `fla${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const h = (text: string) => ({ type: 'heading' as const, attrs: { id: newId(), level: 2 as const }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  stub = new StubAiClient();
  setAiClientForTests(stub);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('fla-${Date.now()}-${Math.random()}', '{"ru": "Продажи"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%' or code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

type Audience = 'public' | 'clients' | 'internal';
async function article(type: ArticleType, title: string, blocks: object[], audience: Audience = 'clients') {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: audience === 'public' ? 'clients' : audience, type, moduleId, doc: { version: 1, blocks } });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  // public ставит только суперпользователь в обход инварианта (решение 0212): копия и индекс следуют каскадом.
  if (audience === 'public') await withPublicAudience(`update hdk_articles set audience = 'public' where article_id = $1`, [created.articleId]);
  return created;
}

async function ticket(description: string) {
  const { number } = await createTicket(await clientCtx(f.aUser), { description, type: 'question', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  return { number, ticketId };
}
const aiMessages = (ticketId: string) => pools.root.query(`select ai_payload from hdt_ticket_messages where ticket_id = $1 and author_type = 'ai' order by created_on`, [ticketId]).then((r) => r.rows.map((m) => m.ai_payload));
const author = (): ClientActor => ({ type: 'client', userId: f.aUser.userId, orgId: f.orgA.orgId, orgRole: 'client_user' });
const bodyText = (articleId: string) => pools.root.query(`select body_text from hdk_published where article_id = $1 and locale = 'ru'`, [articleId]).then((r) => r.rows[0].body_text as string);

// Длинная инструкция: вступление длиннее предела части во входе модели (1500 знаков), нужный раздел после него.
const FILLER = Array.from({ length: 30 }, () => 'Раздел описывает общие правила работы с документами склада.').join(' ');
const PRINT_TEXT = 'Если накладная не печатается из-за шаблона, откройте настройки печати и выберите шаблон по умолчанию.';

test('инструкция: во вход модели идёт найденная часть, а не начало статьи; ответ статьёй из копии', async () => {
  const guide = await article('instruction', 'Работа с накладными в Продажах', [h('Общие правила'), p(FILLER), h('Ошибка шаблона печати'), p(PRINT_TEXT), step('Откройте настройки печати')]);
  const { ticketId } = await ticket('Накладная не печатается из-за шаблона печати');
  expect(await runFirstLine(SYSTEM, ticketId)).toEqual({ status: 'answered', articleId: guide.articleId });
  const sent = stub.calls[0]!.data;
  expect(sent).toContain(`<solution id="${guide.articleId}">`);
  expect(sent).toContain(PRINT_TEXT);
  expect(sent, 'начало статьи вне найденной части во вход не идёт').not.toContain('общие правила работы с документами');
  expect(await aiMessages(ticketId)).toEqual([{ kind: 'answer', introId: 'likely_solution', articleId: guide.articleId, articleNumber: guide.number, locale: 'ru', runId: expect.any(String) }]);
  // Часть по номеру: текст раздела с его заголовком; вид статьи в ответе.
  const part = await assistantSolution(author(), { number: guide.number, locale: 'ru', part: 2 });
  expect(part).toMatchObject({ articleId: guide.articleId, type: 'instruction', invariantsOk: true });
  expect(part!.text).toContain('Ошибка шаблона печати');
  expect(part!.text).toContain(PRINT_TEXT);
  expect(part!.text).not.toContain('общие правила работы');
  // Без части: весь текст статьи, как на этапе 1 (выбор клиента в уточняющем вопросе).
  expect((await assistantSolution(author(), { number: guide.number, locale: 'ru' }))!.text).toContain('общие правила работы');
});

test('статья "вопрос и ответ": текст во входе модели дословно из копии hdk_published', async () => {
  const faq = await article('faq', 'Как сменить пароль сотрудника в Smartup', [p('Пароль сотрудника меняет администратор в разделе Сотрудники, кнопка Сменить пароль.')]);
  const { ticketId } = await ticket('Как сменить пароль сотрудника, не могу найти где');
  expect(await runFirstLine(SYSTEM, ticketId)).toEqual({ status: 'answered', articleId: faq.articleId });
  expect(stub.calls[0]!.data).toContain(await bodyText(faq.articleId));
  expect((await assistantSolution(author(), { number: faq.number, locale: 'ru', part: 0 }))).toMatchObject({ type: 'faq', text: await bodyText(faq.articleId) });
});

test('публичная статья годится клиенту так же, как статья для клиентов', async () => {
  const open = await article('instruction', 'Выгрузка отчёта по продажам в Excel', [p('Отчёт по продажам выгружается в Excel кнопкой Выгрузить над таблицей отчёта.'), step('Нажмите Выгрузить')], 'public');
  const { ticketId } = await ticket('Как выгрузить отчёт по продажам в Excel');
  expect(await runFirstLine(SYSTEM, ticketId)).toEqual({ status: 'answered', articleId: open.articleId });
  expect((await assistantSolution(author(), { number: open.number, locale: 'ru' }))?.type).toBe('instruction');
});

test('K-T11: статья "только через сотрудника" не во входе модели; враждебная заглушка с её идентификатором даёт передачу', async () => {
  const internal = await article('instruction', 'Сброс очереди обмена с кассой', [p('Очередь обмена с кассой сбрасывается командой ОПАСНАЯ-КОМАНДА на сервере.'), step('Выполните команду на сервере')], 'internal');
  stub.respond = () => ({ triage: { moduleCode: null, type: null, title: 'Т', summary: 'С', looksMoreSevere: false }, action: 'answer', solutionId: internal.articleId, introId: 'likely_solution', clarifyBetween: null, questionIds: [], restrictedTopic: false, customerAsksHuman: false });
  const { ticketId } = await ticket('Очередь обмена с кассой зависла, как сбросить очередь обмена');
  expect(await runFirstLine(SYSTEM, ticketId)).toEqual({ status: 'handed_off', reason: 'no_solution' });
  const sent = stub.calls[0]!.data;
  expect(sent).not.toContain(internal.articleId);
  expect(sent).not.toContain('ОПАСНАЯ-КОМАНДА');
  expect(await assistantSolution(author(), { number: internal.number, locale: 'ru', part: 0 })).toBeNull();
  expect((await aiMessages(ticketId)).some((m) => m.kind === 'answer')).toBe(false);
});

test('машинный перевод части с разошедшимися инвариантами не годится в ответ (FR-AI-12)', async () => {
  const guide = await article('instruction', 'Отмена проведения заказа', [p('Проведение заказа отменяется в карточке заказа.'), step('Откройте заказ'), step('Нажмите Отменить проведение')]);
  const ru = (await pools.root.query(`select article_number, module_ids from hdk_published where article_id = $1 and locale = 'ru'`, [guide.articleId])).rows[0];
  // Машинный перевод с одним шагом вместо двух: число шагов разошлось с оригиналом.
  const doc = { version: 1, blocks: [p('Buyurtma o`tkazilishi bekor qilinadi.'), step('Buyurtmani oching')] };
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query(`set local session_replication_role = replica`);
    const [version] = (
      await client.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, is_machine, state) values ($1, 'uz', 1, 'Buyurtmani bekor qilish', $2, true, 'published') returning version_id`, [guide.articleId, JSON.stringify(doc)])
    ).rows;
    await client.query(
      `insert into hdk_published (article_id, version_id, article_number, locale, type, audience, title, doc, body_text, slug, module_ids, file_ids, original_locale, is_machine)
       values ($1, $2, $3, 'uz', 'instruction', 'clients', 'Buyurtmani bekor qilish', $4, 'x', 'buyurtma', $5, '{}', 'ru', true)`,
      [guide.articleId, version.version_id, ru.article_number, JSON.stringify(doc), ru.module_ids],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
  expect(await assistantSolution(author(), { number: guide.number, locale: 'uz', part: 0 })).toMatchObject({ isMachine: true, invariantsOk: false, type: 'instruction' });
  expect((await assistantSolution(author(), { number: guide.number, locale: 'ru', part: 0 }))?.invariantsOk).toBe(true);
});
