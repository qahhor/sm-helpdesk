import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import type { ArticleType } from '@/modules/hdk/pref';
import { createTicket } from '@/modules/hdt/api';
import { replyDraftSource } from '@/modules/hdt/api/reply-draft';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Черновик ответа из решения (веха CMP1-1, часть А; решение 0350, п. 1). Текст решения читается только из
// hdk_published и только от имени автора обращения: сотрудник не вставит клиенту то, что клиент сам не откроет
// (внутреннее, фрагмент для AI, статья другой организации). Модель не вызывается. Пишут только роли ведения обращений.

const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let stub: StubAiClient;
let moduleId: string;
let serial = 0;
const newId = () => `rdr${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  stub = new StubAiClient();
  setAiClientForTests(stub);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('rdr-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

async function article(title: string, steps: string[], opts: { type?: ArticleType; audience?: 'clients' | 'internal' } = {}) {
  const created = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title,
    audience: opts.audience ?? 'clients',
    type: opts.type ?? 'solution',
    moduleId,
    doc: { version: 1, blocks: steps.map(step) },
  });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  return created;
}

async function ticket(locale: 'ru' | 'uz' = 'ru') {
  const { number } = await createTicket(await clientCtx(f.aUser), { description: 'Накладная не печатается', type: 'question', impact: 'minor', locale });
  return number;
}

test('черновик из решения: заголовок и строки копии hdk_published на языке обращения, модель не вызывается', async () => {
  const a = await article('Накладная не печатается', ['Откройте настройки печати.', 'Выберите шаблон по умолчанию.']);
  const number = await ticket();
  const source = await replyDraftSource(staffCtx(f.l1), { number, article: a.number });
  expect(source).toMatchObject({ number: a.number, locale: 'ru', title: 'Накладная не печатается', otherLanguage: false });
  expect(source.lines).toEqual(['Откройте настройки печати.', 'Выберите шаблон по умолчанию.']);
  expect(stub.calls).toHaveLength(0);
});

test('обращение на узбекском без узбекской копии: запасной язык и пометка', async () => {
  const a = await article('Kassa ochilmaydi', ['Перезапустите кассу.']);
  const number = await ticket('uz');
  const source = await replyDraftSource(staffCtx(f.l1), { number, article: a.number });
  expect(source).toMatchObject({ locale: 'ru', otherLanguage: true });
});

test('внутреннее решение и фрагмент для AI клиенту не вставляются', async () => {
  const internal = await article('Только через сотрудника', ['Сбросьте кэш на сервере.'], { audience: 'internal' });
  const fragment = await article('Фрагмент для помощника', ['Короткий ответ.'], { type: 'ai_fragment' });
  const number = await ticket();
  await expect(replyDraftSource(staffCtx(f.l1), { number, article: internal.number })).rejects.toMatchObject({ code: 'not_found' });
  await expect(replyDraftSource(staffCtx(f.l1), { number, article: fragment.number })).rejects.toMatchObject({ code: 'not_found' });
});

test('несуществующие обращение и статья, неверный вход и роль без права ответа отклоняются', async () => {
  const a = await article('Остатки не сходятся', ['Проведите инвентаризацию.']);
  const number = await ticket();
  await expect(replyDraftSource(staffCtx(f.l1), { number: 999_999_999, article: a.number })).rejects.toMatchObject({ code: 'not_found' });
  await expect(replyDraftSource(staffCtx(f.l1), { number, article: 999_999_999 })).rejects.toMatchObject({ code: 'not_found' });
  await expect(replyDraftSource(staffCtx(f.l1), { number: 'x', article: a.number })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(replyDraftSource(staffCtx(await staffWithRole('product')), { number, article: a.number })).rejects.toMatchObject({ code: 'forbidden' });
});
