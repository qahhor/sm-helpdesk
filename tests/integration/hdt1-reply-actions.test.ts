import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { replyTranslationResult, runReplyTranslationJob } from '@/modules/hda/api/reply-translate';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import type { StaffContext } from '@/modules/hdu/api';
import { createTicket } from '@/modules/hdt/api';
import { replyDraftAction, translateReplyAction } from '@/app/[locale]/(agent)/agent/tickets/[number]/actions';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План HDT1, Т3: действия поля ответа поверх модулей. replyDraftAction собирает черновик из опубликованного решения
// шаблонами на языке обращения и отдаёт отказ модуля текстом, а не исключением. translateReplyAction ставит перевод
// с языка интерфейса сотрудника и отдаёт отказ модуля AI текстом на языке сотрудника; модель сама не вызывается.

const session = vi.hoisted(() => ({ current: null as StaffContext | null, locale: 'ru' }));
vi.mock('@/modules/hdu/api', async (original) => ({
  ...(await original<typeof import('@/modules/hdu/api')>()),
  requireStaffActor: async () => {
    if (!session.current) throw new Error('нет сессии в тесте');
    return session.current;
  },
}));
// Переводы из messages/*.json, как у next-intl: пространство имён и язык (по умолчанию язык интерфейса сотрудника).
vi.mock('next-intl/server', () => {
  const read = (locale: string) => JSON.parse(readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8'));
  const pick = (tree: unknown, path: string) => path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree);
  return {
    getLocale: async () => session.locale,
    getTranslations: async (arg?: string | { locale?: string; namespace?: string }) => {
      const { locale = session.locale, namespace = '' } = typeof arg === 'string' ? { namespace: arg } : (arg ?? {});
      const tree = read(locale);
      return (key: string) => {
        const value = pick(tree, namespace ? `${namespace}.${key}` : key);
        if (typeof value !== 'string') throw new Error(`нет перевода ${locale}:${namespace}.${key}`);
        return value;
      };
    },
  };
});

const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
const TRANSLATE: SystemActor = { type: 'system', job: 'ai.reply_translation' };
// Создание обращения ставит свои задания (разбор и другие): считаются только задания перевода ответа.
const translationJobs = () => jobs.sent.filter((job) => job.name === 'ai.reply_translation');
const messages = (locale: string) => JSON.parse(readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8')).agent.ticket;

let f: Fixture;
let stub: StubAiClient;
let jobs: MemoryJobQueue;
let moduleId: string;
let serial = 0;
const newId = () => `hdt1r${String(++serial).padStart(7, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  session.current = staffCtx(f.l1);
  session.locale = 'ru';
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setEmbedderForTests(createStubEmbedder());
  stub = new StubAiClient();
  setAiClientForTests(stub);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('hdt1r-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

async function solution(title: string, steps: string[], audience: 'clients' | 'internal' = 'clients') {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience, type: 'solution', moduleId, doc: { version: 1, blocks: steps.map(step) } });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  return created;
}

async function ticket(locale: 'ru' | 'uz') {
  const { number } = await createTicket(await clientCtx(f.aUser), { description: 'Накладная не печатается', type: 'question', impact: 'minor', locale });
  return number;
}

// --- replyDraftAction ---

test('Т3: черновик из решения: шаблоны языка обращения, шаги дословно, ссылка на статью; модель не вызывается', async () => {
  const a = await solution('Накладная не печатается', ['Откройте настройки печати.', 'Выберите шаблон по умолчанию.']);
  const number = await ticket('ru');
  const result = await replyDraftAction(number, a.number);
  if (!('text' in result)) throw new Error(`ожидался текст, пришло ${JSON.stringify(result)}`);
  const d = messages('ru').replyDraft;
  expect(result.text).toContain(d.intro);
  expect(result.text).toContain('Накладная не печатается');
  expect(result.text).toContain('Откройте настройки печати.');
  expect(result.text).toContain('Выберите шаблон по умолчанию.');
  expect(result.text).toContain(`${process.env.HUB_URL}/ru/help/a/${a.number}`);
  expect(result.text).toContain(d.closing);
  expect(result.text).not.toContain(d.otherLanguage);
  expect(stub.calls).toHaveLength(0);
  // Черновик ничего не отправил.
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_messages m join hdt_tickets t using (ticket_id) where t.number = $1 and m.author_type = 'staff'`, [number])).rows[0].n).toBe(0);
});

test('Т3: обращение на узбекском без узбекской копии: шаблоны на узбекском, пометка о другом языке, ссылка на узбекскую страницу', async () => {
  const a = await solution('Kassa ochilmaydi', ['Перезапустите кассу.']);
  const number = await ticket('uz');
  const result = await replyDraftAction(number, a.number);
  if (!('text' in result)) throw new Error(`ожидался текст, пришло ${JSON.stringify(result)}`);
  const d = messages('uz').replyDraft;
  expect(result.text).toContain(d.intro);
  expect(result.text).toContain(d.otherLanguage);
  expect(result.text).toContain('Перезапустите кассу.');
  expect(result.text).toContain(`/uz/help/a/${a.number}`);
});

test('Т3: внутреннее решение, несуществующие обращение и статья, роль без права ответа: текст отказа, не исключение', async () => {
  const internal = await solution('Только через сотрудника', ['Сбросьте кэш на сервере.'], 'internal');
  const a = await solution('Остатки не сходятся', ['Проведите инвентаризацию.']);
  const number = await ticket('ru');
  const refusal = { error: messages('ru').related.fromSolutionError };
  expect(await replyDraftAction(number, internal.number)).toEqual(refusal);
  expect(await replyDraftAction(999_999_999, a.number)).toEqual(refusal);
  expect(await replyDraftAction(number, 999_999_999)).toEqual(refusal);
  session.current = staffCtx(await staffWithRole('product'));
  expect(await replyDraftAction(number, a.number)).toEqual(refusal);
  // Отказ на языке интерфейса сотрудника.
  session.locale = 'uz';
  expect(await replyDraftAction(number, a.number)).toEqual({ error: messages('uz').related.fromSolutionError });
});

// --- translateReplyAction ---

test('Т3: перевод ответа: задание фонового процесса с языка интерфейса сотрудника, итог тому же сотруднику', async () => {
  const number = await ticket('uz');
  const result = await translateReplyAction(number, 'Перезапустите кассу, пожалуйста.');
  if (!('translationId' in result)) throw new Error(`ожидался перевод, пришло ${JSON.stringify(result)}`);
  // Модель вызывает только фоновый процесс (решение 0361): действие лишь ставит задание.
  expect(stub.calls).toHaveLength(0);
  expect(translationJobs()).toHaveLength(1);
  await runReplyTranslationJob(TRANSLATE, translationJobs()[0]!.data);
  expect(stub.calls[0]!.data).toMatch(/^Перевод с русский на узбекский/);
  expect(stub.calls[0]!.data).toContain('Перезапустите кассу, пожалуйста.');
  expect(await replyTranslationResult(staffCtx(f.l1), { translationId: result.translationId })).toMatchObject({ status: 'ok', locale: 'uz' });
});

test('Т3: перевод ответа: тот же язык, роль без права, несуществующее обращение, длинный текст и выключенная AI-обработка дают текст отказа', async () => {
  const uz = await ticket('uz');
  const ru = await ticket('ru');
  const refusal = { error: messages('ru').replyTranslation.unavailable };
  // Язык интерфейса сотрудника совпал с языком обращения: переводить нечего.
  expect(await translateReplyAction(ru, 'Перезапустите кассу.')).toEqual(refusal);
  expect(await translateReplyAction(999_999_999, 'Перезапустите кассу.')).toEqual(refusal);
  expect(await translateReplyAction(uz, 'х'.repeat(3001))).toEqual(refusal);
  // Роль без права ответа; интерфейс сотрудника на узбекском, обращение на узбекском: отказ на языке интерфейса.
  session.current = staffCtx(await staffWithRole('product'));
  expect(await translateReplyAction(uz, 'Перезапустите кассу.')).toEqual(refusal);
  session.current = staffCtx(f.l1);
  session.locale = 'uz';
  expect(await translateReplyAction(uz, 'Kassani qayta işga tuşiring.')).toEqual({ error: messages('uz').replyTranslation.unavailable });
  session.locale = 'ru';
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  expect(await translateReplyAction(uz, 'Перезапустите кассу.')).toEqual(refusal);
  expect(stub.calls).toHaveLength(0);
  expect(translationJobs()).toHaveLength(0);
});
