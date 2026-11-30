import { expect, test } from 'vitest';
import { saveSolutionDraft, saveSolutionMeta, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { ARTICLE_TYPES } from '@/modules/hdk/pref';
import { articleTemplate, solutionTemplate } from '@/modules/hdk/template';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';

// Веха K0, задача 3 (KB-34; решение 0191): шесть видов статей; регламент только внутренний (проверяет база); вид
// задаёт заготовку и обязательные поля публикации. Решение остаётся как на этапе 1.

const LABELS = { what: 'Что видит пользователь', why: 'Почему так происходит', do: 'Что сделать' };
let serial = 0;
const newId = () => `kbt${String(++serial).padStart(10, '0')}`;

/** Черновик вида type суперпользователем: статья, черновик на русском, строка языка. */
async function draft(type: string, audience: 'clients' | 'internal', moduleId: string | null, doc: unknown) {
  const a = (await pools.root.query(`insert into hdk_articles (type, audience, module_id, original_locale) values ($1, $2, $3, 'ru') returning article_id, number`, [type, audience, moduleId])).rows[0];
  const v = (await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc) values ($1, 'ru', 1, 'Как выгрузить отчёт', $2) returning version_id`, [a.article_id, doc])).rows[0];
  await pools.root.query(`insert into hdk_article_translations (article_id, locale, draft_version_id) values ($1, 'ru', $2)`, [a.article_id, v.version_id]);
  return { articleId: a.article_id as string, number: Number(a.number) };
}

test('the database accepts six article types and nothing else', async () => {
  expect([...ARTICLE_TYPES]).toEqual(['solution', 'instruction', 'faq', 'release_note', 'regulation', 'ai_fragment']);
  for (const type of ARTICLE_TYPES) await pools.root.query(`insert into hdk_articles (type, audience, original_locale) values ($1, 'internal', 'ru')`, [type]);
  await expect(pools.root.query(`insert into hdk_articles (type, audience, original_locale) values ('memo', 'internal', 'ru')`)).rejects.toThrow(/hdk_articles_c1/);
});

test('regulation with clients audience is refused by the database', async () => {
  await expect(pools.root.query(`insert into hdk_articles (type, audience, original_locale) values ('regulation', 'clients', 'ru')`)).rejects.toThrow(/hdk_articles_c12/);
  const regulation = await draft('regulation', 'internal', null, solutionTemplate(LABELS, newId));
  await expect(pools.root.query(`update hdk_articles set audience = 'clients' where article_id = $1`, [regulation.articleId])).rejects.toThrow(/hdk_articles_c12/);
  // Точка входа сотрудника отказывает раньше базы: схема знает правило вида.
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  await expect(saveSolutionMeta(l2, { number: regulation.number, moduleId: null, audience: 'clients' })).rejects.toMatchObject({ code: 'conflict' });
  await expect(saveSolutionMeta(l2, { number: regulation.number, moduleId: null, audience: 'clients', type: 'regulation' })).rejects.toMatchObject({ code: 'invalid_input' });
  // Решение можно сделать регламентом, пока оно внутреннее.
  const solution = await draft('solution', 'internal', null, solutionTemplate(LABELS, newId));
  await saveSolutionMeta(l2, { number: solution.number, moduleId: null, audience: 'internal', type: 'regulation' });
  expect((await solutionEditorState(l2, { number: solution.number }))!.type).toBe('regulation');
  // Смена вида меняет правило видимости (регламент только внутренний): журнал той же транзакцией (находка B11 проверки
  // K0, решение 0199). Сохранение без смены вида строки не добавляет.
  const typeAudit = () => pools.root.query(`select diff from hdc_audit_log where action = 'solution.type_changed' and object_id = $1`, [solution.articleId]).then((r) => r.rows.map((x) => x.diff));
  expect(await typeAudit()).toEqual([{ number: solution.number, from: 'solution', to: 'regulation' }]);
  await saveSolutionMeta(l2, { number: solution.number, moduleId: null, audience: 'internal', type: 'regulation' });
  await saveSolutionMeta(l2, { number: solution.number, moduleId: null, audience: 'internal' });
  expect(await typeAudit()).toHaveLength(1);
});

test('instruction without a step block cannot be published', async () => {
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const paragraph = { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'p000000001' }, content: [{ type: 'text', text: 'Откройте раздел отчётов.' }] }] };
  // Модуль у инструкции необязателен, шаг обязателен.
  const instruction = await draft('instruction', 'clients', null, paragraph);
  const state = (await solutionEditorState(l2, { number: instruction.number }))!;
  expect(state.review.readiness.items).toMatchObject({ title: true, module: true, steps: false });
  const refused = await publishSolution(l2, { number: instruction.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision, confirmFindings: true });
  expect(refused.status).toBe('not_ready');
  const doc = articleTemplate('instruction', LABELS, newId);
  const step = doc.blocks[1] as { content: { content?: unknown[] }[] };
  step.content[0]!.content = [{ type: 'text', text: 'Нажмите "Выгрузить".' }];
  const saved = await saveSolutionDraft(l2, { number: instruction.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision, title: 'Как выгрузить отчёт', doc, summary: 'Отчёт выгружается кнопкой.' });
  if (saved.status !== 'saved') throw new Error('черновик не сохранён');
  const published = await publishSolution(l2, { number: instruction.number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, confirmFindings: true });
  expect(published.status).toBe('published');
  expect((await pools.root.query(`select type from hdk_published where article_id = $1`, [instruction.articleId])).rows).toEqual([{ type: 'instruction' }]);
  expect((await pools.root.query(`select article_type from hdk_search_documents where ref_id = $1`, [instruction.articleId])).rows.length).toBeLessThanOrEqual(1);
});

test('solution keeps its template and required fields as before', async () => {
  serial = 0;
  const viaType = articleTemplate('solution', LABELS, newId);
  serial = 0;
  expect(viaType).toEqual(solutionTemplate(LABELS, newId));
  // Решение без модуля не публикуется, как на этапе 1; у FAQ ни модуль, ни шаг не обязательны.
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const doc = solutionTemplate(LABELS, newId);
  (doc.blocks[5] as { content: { content?: unknown[] }[] }).content[0]!.content = [{ type: 'text', text: 'Перезапустите отчёт.' }];
  const solution = await draft('solution', 'clients', null, doc);
  expect((await solutionEditorState(l2, { number: solution.number }))!.review.readiness.items).toMatchObject({ module: false, steps: true });
  const faq = await draft('faq', 'clients', null, articleTemplate('faq', LABELS, newId));
  expect((await solutionEditorState(l2, { number: faq.number }))!.review.readiness.items).toMatchObject({ module: true, steps: true });
});
