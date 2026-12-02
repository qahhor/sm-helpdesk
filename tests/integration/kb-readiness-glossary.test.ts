import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { saveGlossaryTerm } from '@/modules/hdk/api/glossary';
import { publishSolution } from '@/modules/hdk/api/publish';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K5, поток Б, задача 6 (UX-W-15; решения 9 и 10 плана K5; решение 0241): пункт готовности "термины по
// глоссарию". Запрещённый вариант в тексте версии делает пункт невыполненным предупреждением: публикация не закрыта.
// Термин в блоке кода, в тексте с отметкой code и в адресе ссылки пункт не трогает; язык версии свой.

let f: Fixture;
let moduleId: string;

const p = (id: string, ...content: object[]) => ({ type: 'paragraph' as const, attrs: { id }, content });
const t = (text: string, marks?: object[]) => ({ type: 'text' as const, text, ...(marks ? { marks } : {}) });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, t(text))] });
const doc = (...blocks: object[]) => ({ version: 1 as const, blocks });
const CLEAN = doc(
  p('pwhat00001', t('Заказ не проводится, если '), t('заявка', [{ type: 'code' }]), t(' пуста. Адрес '), t('справки', [{ type: 'link', attrs: { href: 'https://smartup.uz/zayavka' } }])),
  { type: 'codeBlock', attrs: { id: 'code000001' }, content: [t('select * from заявка')] },
  step('step000001', 'Откройте заказ'),
);
const WITH_VARIANT = doc(p('pwhat00001', t('Заявка не проводится')), step('step000001', 'Откройте заказ'));

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('gl-${Date.now()}', '{"ru": "Заказы"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
  await saveGlossaryTerm(staffCtx(f.adminStaff), { terms: { ru: 'заказ', uz: 'buyurtma' }, forbidden: { ru: ['заявка'], uz: ['zayavka'] } });
});
afterEach(() => setJobQueueForTests(null));

const author = () => staffCtx(f.l1);
const publisher = () => staffCtx(f.care);
const item = (review: { readiness: { extra?: { key: string; ok: boolean; blocking: boolean }[] } }) => review.readiness.extra?.find((e) => e.key === 'glossary');

async function state(number: number, locale?: 'ru' | 'uz') {
  const s = await solutionEditorState(author(), { number, ...(locale ? { locale } : {}) });
  if (!s) throw new Error('нет статьи');
  return s;
}

test('a forbidden variant is a warning, publishing stays open', async () => {
  const created = await createDraftArticle(author(), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Заказ не проводится', audience: 'clients', moduleId, doc: WITH_VARIANT });
  const s = await state(created.number);
  expect(item(s.review)).toEqual({ key: 'glossary', ok: false, blocking: false });
  expect(s.review.readiness.ready).toBe(true);
  // Замена термином в тексте: пункт выполнен.
  const fixed = await saveSolutionDraft(author(), { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, title: 'Заказ не проводится', doc: CLEAN, summary: 'Ответ в одном предложении.' });
  if (fixed.status !== 'saved') throw new Error('не сохранено');
  expect(item(fixed.review)).toEqual({ key: 'glossary', ok: true, blocking: false });
  // Снова вариант: публикует публикующий без подтверждения, пункт только предупреждает.
  const back = await saveSolutionDraft(author(), { number: created.number, locale: 'ru', versionId: fixed.versionId, revision: fixed.revision, title: 'Заказ не проводится', doc: WITH_VARIANT, summary: 'Ответ в одном предложении.' });
  if (back.status !== 'saved') throw new Error('не сохранено');
  expect(item(back.review)).toEqual({ key: 'glossary', ok: false, blocking: false });
  expect((await publishSolution(publisher(), { number: created.number, locale: 'ru', versionId: back.versionId, revision: back.revision, confirmFindings: false })).status).toBe('published');
});

test('code, code blocks and link addresses do not count, the variant of another language does not count', async () => {
  const created = await createDraftArticle(author(), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Заказ не проводится', audience: 'clients', moduleId, doc: CLEAN });
  expect(item((await state(created.number)).review)).toEqual({ key: 'glossary', ok: true, blocking: false });
  // Узбекский вариант в русском тексте не ищется: у каждого языка свои варианты.
  const s = await state(created.number);
  const uzWord = doc(p('pwhat00001', t('zayavka sozlamalari')), step('step000001', 'Откройте заказ'));
  const saved = await saveSolutionDraft(author(), { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, title: 'Заказ не проводится', doc: uzWord, summary: 'Ответ в одном предложении.' });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  expect(item(saved.review)).toEqual({ key: 'glossary', ok: true, blocking: false });
});

test('without a glossary the item is done', async () => {
  await pools.root.query(`delete from hdk_glossary_terms`);
  const created = await createDraftArticle(author(), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Заказ не проводится', audience: 'clients', moduleId, doc: WITH_VARIANT });
  expect(item((await state(created.number)).review)).toEqual({ key: 'glossary', ok: true, blocking: false });
});
