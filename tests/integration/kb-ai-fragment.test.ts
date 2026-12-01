import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import { runFirstLine } from '@/modules/hda/first-line/run';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { assistantSolution } from '@/modules/hdk/api/assistant';
import { clientAssistantArticle, clientSolutionPage } from '@/modules/hdk/api/client';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { searchKb } from '@/modules/hdk/api/kb-search';
import { clientHelpArticle } from '@/modules/hdk/api/reader';
import { archiveSolution, publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { relatedSolutions, suggestForClient, suggestForWidget } from '@/modules/hdk/api/suggest';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import type { ArticleType } from '@/modules/hdk/pref';
import { createTicket } from '@/modules/hdt/api';
import { embedAiView } from '@/modules/hdt/api/embed-ai';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Фрагмент для AI (веха K4, поток Г, задача 10; KB-28; решение 16 плана K4, решение владельца 0229, п. 3). Фрагмент с
// аудиторией clients скрыт от клиента по виду: его нет в подсказке формы и виджета, страница по прямому адресу
// отвечает "не найдено". Помощник первой линии читает его правами клиента и отвечает его утверждённым текстом, в
// сообщении и письме без ссылки на страницу. Сотрудник видит фрагмент в связанных решениях. Внутренний фрагмент
// клиенту не достаётся никаким путём.

const SYSTEM: SystemActor = { type: 'system', job: 'ai.first_line' };
const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let stub: StubAiClient;
let moduleId: string;
let serial = 0;
const newId = () => `kaf${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  stub = new StubAiClient();
  setAiClientForTests(stub);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('kaf-${Date.now()}-${Math.random()}', '{"ru": "Отчёты"}') returning module_id`)).rows[0].module_id as string;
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

async function article(type: ArticleType, title: string, text: string, audience: 'clients' | 'internal' = 'clients') {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience, type, moduleId, doc: { version: 1, blocks: [p(text)] } });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  return created;
}

async function ticket(description: string) {
  const { number } = await createTicket(await clientCtx(f.aUser), { description, type: 'question', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  return { number, ticketId };
}
const client = (): ClientActor => ({ type: 'client', userId: f.aUser.userId, orgId: f.orgA.orgId, orgRole: 'client_user' });
const tezMail = (ticketId: string) => pools.root.query(`select payload from hdn_outbox where ticket_id = $1 and template = 'tez_answer'`, [ticketId]).then((r) => r.rows.map((row) => row.payload));

const CACHE = 'Кеш отчётов сбрасывается кнопкой Обновить данные в правом верхнем углу отчёта.';

test('фрагмент не виден клиенту в подсказке формы, виджете и по прямому адресу; статья для чтения с той же фразой видна', async () => {
  const fragment = await article('ai_fragment', 'Сброс кеша отчётов', CACHE);
  const faq = await article('faq', 'Как сбросить кеш отчётов', CACHE);
  const ctx = await clientCtx(f.aUser);
  const text = 'Кеш отчётов сбрасывается кнопкой обновить данные';
  for (const suggest of [suggestForClient, suggestForWidget]) {
    const numbers = (await suggest(ctx, { text, sessionId: randomUUID(), locale: 'ru' })).items.map((i) => i.number);
    expect(numbers, suggest.name).toContain(faq.number);
    expect(numbers, suggest.name).not.toContain(fragment.number);
  }
  expect(await clientSolutionPage(ctx, { ref: String(fragment.number), locale: 'ru' })).toBeNull();
  expect(await clientSolutionPage(ctx, { ref: `${fragment.number}-sbros-kesha-otchyotov`, locale: 'uz' })).toBeNull();
  expect((await clientSolutionPage(ctx, { ref: String(faq.number), locale: 'ru' }))?.kind).toBe('solution');
  // Архивный фрагмент тоже "не найдено", а не "больше не действует": номер фрагмента клиенту ничего не говорит.
  // Контроль: архивная статья для чтения отвечает "больше не действует".
  await archiveSolution(staffCtx(f.care), { number: faq.number });
  expect((await clientSolutionPage(ctx, { ref: String(faq.number), locale: 'ru' }))?.kind).toBe('archived');
  await archiveSolution(staffCtx(f.care), { number: fragment.number });
  expect(await clientSolutionPage(ctx, { ref: String(fragment.number), locale: 'ru' })).toBeNull();
  // Страница статьи кабинета K3 (/help/a): то же правило (находка B-M1 прохода исправлений).
  expect((await clientHelpArticle(ctx, { ref: String(faq.number), locale: 'ru' }))?.kind).toBe('archived');
  expect(await clientHelpArticle(ctx, { ref: String(fragment.number), locale: 'ru' })).toBeNull();
});

test('помощник отвечает утверждённым текстом фрагмента: в сообщении и письме без ссылки на страницу', async () => {
  const fragment = await article('ai_fragment', 'Сброс кеша отчётов', CACHE);
  const { number, ticketId } = await ticket('Как сбросить кеш отчётов, данные в отчёте старые');
  expect(await runFirstLine(SYSTEM, ticketId)).toEqual({ status: 'answered', articleId: fragment.articleId });
  expect(stub.calls[0]!.data).toContain(CACHE);
  expect(await assistantSolution(client(), { number: fragment.number, locale: 'ru' })).toMatchObject({ type: 'ai_fragment', text: CACHE });
  // Сообщение Теза на портале: документ копии без адреса страницы.
  const shown = await clientAssistantArticle({ actor: client() }, { number: fragment.number, locale: 'ru' });
  expect(shown).toMatchObject({ canonicalRef: null, solution: { articleId: fragment.articleId, title: 'Сброс кеша отчётов' } });
  expect(JSON.stringify(shown!.solution.doc)).toContain(CACHE);
  // Виджет: то же без ссылки.
  const payload = (await pools.root.query(`select ai_payload from hdt_ticket_messages where ticket_id = $1 and author_type = 'ai'`, [ticketId])).rows[0].ai_payload;
  const view = await embedAiView({ actor: client() }, { payload, ticketNumber: number, createdOn: new Date(), locale: 'ru' });
  expect(view).toMatchObject({ kind: 'answer', solution: { title: 'Сброс кеша отчётов', ref: null } });
  // Письмо: строки фрагмента, адреса страницы нет.
  const [mail] = await tezMail(ticketId);
  expect(mail).toMatchObject({ solutionTitle: 'Сброс кеша отчётов', lines: [CACHE] });
  expect(mail).not.toHaveProperty('solutionUrl');
});

test('статья для чтения в ответе помощника по-прежнему со ссылкой на страницу', async () => {
  const faq = await article('faq', 'Как сбросить кеш отчётов', CACHE);
  const { ticketId } = await ticket('Как сбросить кеш отчётов, данные в отчёте старые');
  expect(await runFirstLine(SYSTEM, ticketId)).toEqual({ status: 'answered', articleId: faq.articleId });
  expect((await clientAssistantArticle({ actor: client() }, { number: faq.number, locale: 'ru' }))?.canonicalRef).toMatch(new RegExp(`^${faq.number}-`));
  const [mail] = await tezMail(ticketId);
  expect(mail).toMatchObject({ solutionUrl: `/help/a/${faq.number}` });
});

test('сотрудник видит фрагмент в связанных решениях обращения, с видом статьи', async () => {
  const fragment = await article('ai_fragment', 'Сброс кеша отчётов', CACHE);
  const { ticketId } = await ticket('Как сбросить кеш отчётов в отчёте');
  await pools.root.query(`update hdt_tickets set title = 'Как сбросить кеш отчётов' where ticket_id = $1`, [ticketId]);
  const related = await relatedSolutions(staffCtx(f.l1), { ticketId });
  expect(related).toContainEqual(expect.objectContaining({ number: fragment.number, type: 'ai_fragment', audience: 'clients' }));
});

test('внутренний фрагмент клиенту не достаётся никаким путём', async () => {
  const SECRET = 'ВНУТРЕННИЙ-ФРАГМЕНТ: кеш отчётов сбрасывается служебной командой на сервере.';
  const internal = await article('ai_fragment', 'Служебный сброс кеша отчётов', SECRET, 'internal');
  const ctx = await clientCtx(f.aUser);
  for (const suggest of [suggestForClient, suggestForWidget]) expect((await suggest(ctx, { text: 'кеш отчётов сбрасывается служебной командой', sessionId: randomUUID(), locale: 'ru' })).items).toEqual([]);
  expect(await clientSolutionPage(ctx, { ref: String(internal.number), locale: 'ru' })).toBeNull();
  expect(await clientAssistantArticle(ctx, { number: internal.number, locale: 'ru' })).toBeNull();
  expect(await assistantSolution(client(), { number: internal.number, locale: 'ru' })).toBeNull();
  const found = await searchKb(client(), { text: 'кеш отчётов сбрасывается служебной командой', locale: 'ru', includeUnlisted: true });
  expect(found.hits.map((h) => h.articleId)).not.toContain(internal.articleId);
  stub.respond = () => ({ triage: { moduleCode: null, type: null, title: 'Т', summary: 'С', looksMoreSevere: false }, action: 'answer', solutionId: internal.articleId, introId: 'likely_solution', clarifyBetween: null, questionIds: [], restrictedTopic: false, customerAsksHuman: false });
  const { ticketId } = await ticket('Кеш отчётов не сбрасывается, нужна служебная команда');
  expect((await runFirstLine(SYSTEM, ticketId)).status).toBe('handed_off');
  for (const call of stub.calls) {
    expect(call.data).not.toContain('ВНУТРЕННИЙ-ФРАГМЕНТ');
    expect(call.data).not.toContain(internal.articleId);
  }
});
