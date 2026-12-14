import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { searchReplyArticles } from '@/modules/hdk/api/reply-articles';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import type { ArticleType } from '@/modules/hdk/pref';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Вставка статьи или решения по "?" (план GAP1, пункт CR-4; решение 0520): сотрудник ищет по справке, в выдаче только
// то, что откроет клиент (public и clients), ссылка на языке обращения, превью из "Коротко" копии kb_published.

const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let moduleId: string;
let serial = 0;
const newId = () => `rpa${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });
// Слово без цифр: цифры в заголовке проверка публикации считает находкой.
const word = `Гаммаштрих${[...String(Date.now())].map((d) => 'абвгдежзик'[Number(d)]).join('')}`;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('rpa-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

async function article(title: string, opts: { type?: ArticleType; audience?: 'clients' | 'internal' } = {}) {
  const created = await createDraftArticle(staffCtx(f.l1), {
    summary: `Коротко про ${title}.`,
    locale: 'ru',
    title,
    audience: opts.audience ?? 'clients',
    type: opts.type ?? 'solution',
    moduleId,
    doc: { version: 1, blocks: [step('Откройте настройки печати.')] },
  });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  return created;
}

test('находит решения и инструкции для клиентов, ссылка на языке обращения, превью из "Коротко"', async () => {
  const clients = await article(`${word} накладная не печатается`);
  const guide = await article(`${word} печать чека`, { type: 'instruction' });
  const items = await searchReplyArticles(staffCtx(f.l1), { q: word, locale: 'uz' });
  const numbers = items.map((item) => item.number);
  expect(numbers).toContain(clients.number);
  expect(numbers).toContain(guide.number);
  const found = items.find((item) => item.number === clients.number)!;
  expect(found).toMatchObject({ title: `${word} накладная не печатается`, summary: `Коротко про ${word} накладная не печатается.`, type: 'solution', audience: 'clients', locale: 'ru' });
  expect(found.link).toMatch(new RegExp(`^${word} накладная не печатается\\nhttps?://[^/]+/uz/help/a/${clients.number}-`));
});

test('внутренняя статья и фрагмент для AI в выдачу не попадают', async () => {
  const internal = await article(`${word} только через сотрудника`, { audience: 'internal' });
  const fragment = await article(`${word} фрагмент помощника`, { type: 'ai_fragment' });
  const items = await searchReplyArticles(staffCtx(f.l1), { q: word, locale: 'ru' });
  const numbers = items.map((item) => item.number);
  expect(numbers).not.toContain(internal.number);
  expect(numbers).not.toContain(fragment.number);
});

test('короткий запрос пуст, неверный вход отклоняется', async () => {
  expect(await searchReplyArticles(staffCtx(f.l1), { q: ' я ', locale: 'ru' })).toEqual([]);
  await expect(searchReplyArticles(staffCtx(f.l1), { q: 'склад', locale: 'de' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(searchReplyArticles(staffCtx(f.l1), { q: 'склад', locale: 'ru', orgId: f.orgA })).rejects.toMatchObject({ code: 'invalid_input' });
});
