import type { PoolClient } from 'pg';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor, StaffActor, SystemActor } from '@/db/with-actor';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { FLOW_TRANSITIONS } from '@/modules/hdk/flow';
import { VERSION_STATES, type VersionState } from '@/modules/hdk/pref';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';

// Веха K2, задача 1 (KB-09, KB-20; ТЗ 18.7, строки 4321-4334; решения 1-3 плана K2): состояния версии и переходы в
// базе. Политики отвечают, кто может трогать строку, триггер app.hdk_article_versions_guard(), какой переход
// разрешён. Каждый запрос идёт напрямую в базу под ролью hub_app в транзакции, которая откатывается: проверяется
// сама база, а не слой api.

const SYSTEM: SystemActor = { type: 'system', job: 'kb-version-states' };
const DOC = JSON.stringify({ version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'p000000001' }, content: [{ type: 'text', text: 'Текст' }] }] });

beforeEach(() => setJobQueueForTests(new MemoryJobQueue()));
afterEach(() => setJobQueueForTests(null));

const spaceId = async (code: string) => (await pools.root.query(`select space_id from hdk_spaces where code = $1`, [code])).rows[0].space_id as string;

/** Статья в пространстве и версия в нужном состоянии, суперпользователем. */
async function versionIn(state: VersionState, opts: { space?: string; locale?: 'ru' | 'uz' } = {}): Promise<{ articleId: string; versionId: string }> {
  const space = await spaceId(opts.space ?? 'clients');
  const a = (await pools.root.query(`insert into hdk_articles (audience, original_locale, space_id) values ('clients', 'ru', $1) returning article_id`, [space])).rows[0];
  const v = (
    await pools.root.query(
      `insert into hdk_article_versions (article_id, locale, number, title, doc, state, scheduled_at) values ($1, $2, 1, 'Версия', $3, $4, $5) returning version_id`,
      [a.article_id, opts.locale ?? 'ru', DOC, state, state === 'scheduled' ? new Date(Date.now() + 3_600_000) : null],
    )
  ).rows[0];
  return { articleId: a.article_id, versionId: v.version_id };
}

/** Запрос от имени актора (или суперпользователем без актора) в транзакции, которая всегда откатывается. */
async function attempt(actor: Actor | 'root', sql: string, params: unknown[]): Promise<{ rows: number; code: string | null }> {
  const client: PoolClient = await (actor === 'root' ? pools.root : pools.app).connect();
  try {
    await client.query('begin');
    if (actor !== 'root')
      await client.query(`select set_config('app.actor_type', $1, true), set_config('app.user_id', $2, true), set_config('app.staff_role', $3, true)`, [
        actor.type,
        'userId' in actor ? actor.userId : '',
        actor.type === 'staff' ? actor.staffRole : '',
      ]);
    const result = await client.query(sql, params);
    return { rows: result.rowCount ?? 0, code: null };
  } catch (error) {
    return { rows: 0, code: (error as { code?: string }).code ?? 'unknown' };
  } finally {
    await client.query('rollback').catch(() => {});
    client.release();
  }
}

const move = (actor: Actor | 'root', versionId: string, to: VersionState) =>
  attempt(actor, `update hdk_article_versions set state = $2, scheduled_at = case when $2 = 'scheduled' then now() + interval '1 hour' else scheduled_at end where version_id = $1`, [versionId, to]);
const moved = async (actor: Actor | 'root', versionId: string, to: VersionState) => (await move(actor, versionId, to)).rows === 1;

/**
 * Пять ролей и сотрудник с личным уровнем 3 (рецензент). product здесь читатель личным уровнем 1: с вехи K2 (миграция 0163,
 * решение 0211) он по умолчанию рецензент "Для клиентов", а проверка ниже держит права читателя.
 */
async function reader(): Promise<StaffActor> {
  const m = await staffWithRole('product');
  for (const code of ['help', 'clients', 'internal']) await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 1)`, [await spaceId(code), m.userId]);
  return m.actor;
}

async function actors(): Promise<Record<string, StaffActor>> {
  const reviewer = await staffWithRole('agent_l1');
  for (const code of ['help', 'clients', 'internal'])
    await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 3)`, [await spaceId(code), reviewer.userId]);
  return {
    agent_l1: (await staffWithRole('agent_l1')).actor,
    reviewer: reviewer.actor,
    agent_l2: (await staffWithRole('agent_l2')).actor,
    care: (await staffWithRole('care')).actor,
    product: await reader(),
    admin: (await staffWithRole('admin')).actor,
  };
}

test('database refuses every transition outside 18.7 for each of the five roles and the system', async () => {
  const staff = await actors();
  const everyone: [string, Actor | 'root'][] = [...Object.entries(staff), ['system', SYSTEM], ['root', 'root']];
  const fromState = new Map<VersionState, string>();
  for (const state of VERSION_STATES) fromState.set(state, (await versionIn(state)).versionId);
  for (const from of VERSION_STATES)
    for (const to of VERSION_STATES) {
      if (from === to || FLOW_TRANSITIONS.some((t) => t.from === from && t.to === to)) continue;
      for (const [who, actor] of everyone) expect(await moved(actor, fromState.get(from)!, to), `${who}: ${from} -> ${to}`).toBe(false);
    }
  // Переходы таблицы ниже своего уровня (18.5): читатель ничего, автор не утверждает и не публикует, рецензент не
  // публикует, публикующий не отклоняет чужое на проверке, сотрудник любого уровня не публикует запланированное.
  const below: [string, VersionState, VersionState][] = [
    ['product', 'draft', 'in_review'],
    ['product', 'draft', 'rejected'],
    ['agent_l1', 'in_review', 'approved'],
    ['agent_l1', 'in_review', 'draft'],
    ['agent_l1', 'draft', 'published'],
    ['agent_l1', 'published', 'superseded'],
    ['reviewer', 'approved', 'published'],
    ['reviewer', 'approved', 'scheduled'],
    ['reviewer', 'scheduled', 'approved'],
    ['agent_l2', 'in_review', 'rejected'],
    ['care', 'approved', 'rejected'],
    ['agent_l2', 'scheduled', 'published'],
    ['admin', 'scheduled', 'published'],
  ];
  for (const [who, from, to] of below) expect(await moved(staff[who]!, fromState.get(from)!, to), `${who}: ${from} -> ${to}`).toBe(false);
  // Переходы таблицы без условий рецензии своим уровнем проходят.
  const allowed: [string, VersionState, VersionState][] = [
    ['agent_l1', 'draft', 'rejected'],
    ['agent_l2', 'draft', 'published'],
    ['agent_l2', 'published', 'superseded'],
    ['care', 'scheduled', 'approved'],
    ['admin', 'scheduled', 'rejected'],
    ['admin', 'in_review', 'rejected'],
  ];
  for (const [who, from, to] of allowed) expect(await moved(staff[who]!, fromState.get(from)!, to), `${who}: ${from} -> ${to}`).toBe(true);
  expect(await moved(SYSTEM, fromState.get('scheduled')!, 'published')).toBe(true);
  // Сотрудник не создаёт версию сразу на проверке, утверждённой или запланированной: только черновик.
  const a = await versionIn('published');
  for (const state of ['in_review', 'approved', 'scheduled', 'rejected'] as const)
    expect(
      (await attempt(staff.admin!, `insert into hdk_article_versions (article_id, locale, number, doc, state, scheduled_at) values ($1, 'uz', 1, $2, $3, now() + interval '1 hour')`, [a.articleId, DOC, state])).rows,
      `admin вставляет ${state}`,
    ).toBe(0);
});

test('text of a version in review, approved or scheduled cannot change', async () => {
  const staff = await actors();
  for (const state of ['in_review', 'approved', 'scheduled', 'published', 'superseded', 'rejected'] as const) {
    const { versionId } = await versionIn(state);
    for (const [who, actor] of [['admin', staff.admin!], ['system', SYSTEM], ['root', 'root']] as const) {
      const titled = await attempt(actor, `update hdk_article_versions set title = 'Другой' where version_id = $1`, [versionId]);
      expect(titled.rows, `${who}: заголовок в ${state}`).toBe(0);
      const doc = await attempt(actor, `update hdk_article_versions set doc = jsonb_set(doc, '{blocks}', '[]') where version_id = $1`, [versionId]);
      expect(doc.rows, `${who}: документ в ${state}`).toBe(0);
    }
  }
  // Текст не меняется и в одном запросе с отправкой на проверку: на проверку уходит то, что видел автор.
  const draft = await versionIn('draft');
  expect((await attempt('root', `update hdk_article_versions set state = 'in_review', title = 'Подмена' where version_id = $1`, [draft.versionId])).rows).toBe(0);
  // Черновик правится как раньше.
  expect((await attempt(staff.agent_l1!, `update hdk_article_versions set title = 'Новый' where version_id = $1`, [draft.versionId])).rows).toBe(1);
});

test('one working version per language and one scheduled', async () => {
  const insert = (articleId: string, number: number, state: VersionState, locale = 'ru') =>
    pools.root.query(`insert into hdk_article_versions (article_id, locale, number, doc, state, scheduled_at) values ($1, $2, $3, $4, $5, $6)`, [
      articleId,
      locale,
      number,
      DOC,
      state,
      state === 'scheduled' ? new Date(Date.now() + 3_600_000) : null,
    ]);
  for (const [first, second] of [
    ['draft', 'in_review'],
    ['in_review', 'approved'],
    ['approved', 'draft'],
    ['scheduled', 'scheduled'],
  ] as const) {
    const a = await versionIn(first);
    await expect(insert(a.articleId, 2, second), `${first} и ${second}`).rejects.toMatchObject({ code: '23505' });
    // Другой язык той же статьи не мешает.
    await insert(a.articleId, 1, second, 'uz');
  }
  // Запланированная не мешает черновику срочной правки, опубликованная тоже; отклонённых сколько угодно.
  const s = await versionIn('scheduled');
  await insert(s.articleId, 2, 'published');
  await insert(s.articleId, 3, 'draft');
  await insert(s.articleId, 4, 'rejected');
  await insert(s.articleId, 5, 'rejected');
  // Запланированная без времени публикации не бывает.
  const d = await versionIn('approved');
  await expect(pools.root.query(`update hdk_article_versions set state = 'scheduled', scheduled_at = null where version_id = $1`, [d.versionId])).rejects.toThrow(/hdk_article_versions_c10/);
});

test('rejected version stays in history and frees the language for a new draft', async () => {
  const author = await staffWithRole('agent_l1');
  const created = await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Отклонить', audience: 'clients', doc: JSON.parse(DOC) });
  const state = await solutionEditorState(staffCtx(author), { number: created.number });
  const versionId = state!.current.versionId;
  expect((await attempt(author.actor, `update hdk_article_versions set state = 'rejected' where version_id = $1`, [versionId])).rows).toBe(1);
  await pools.root.query(`update hdk_article_versions set state = 'rejected' where version_id = $1`, [versionId]);
  // Из отклонённой никуда.
  for (const to of VERSION_STATES.filter((s) => s !== 'rejected')) expect(await moved('root', versionId, to), `rejected -> ${to}`).toBe(false);
  // Язык свободен: автор создаёт новый черновик того же языка, отклонённая версия на месте.
  expect(
    (await attempt(author.actor, `insert into hdk_article_versions (article_id, locale, number, doc) values ($1, 'ru', 2, $2)`, [created.articleId, DOC])).rows,
  ).toBe(1);
  const left = await pools.root.query(`select number, state from hdk_article_versions where article_id = $1`, [created.articleId]);
  expect(left.rows).toEqual([{ number: 1, state: 'rejected' }]);
});

test('stage 1 publish of a draft by a publisher still works in Clients and Internal', async () => {
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  const author = staffCtx(await staffWithRole('agent_l1'));
  const publisher = staffCtx(await staffWithRole('agent_l2'));
  const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
  const doc = { version: 1 as const, blocks: [p('pwhat00001', 'Остаток не списывается'), { type: 'step' as const, attrs: { id: 'step000001' }, content: [p('step000001p', 'Откройте Склад')] }] };
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  for (const audience of ['clients', 'internal'] as const) {
    const created = await createDraftArticle(author, { summary: 'Ответ в одном предложении.', locale: 'ru', title: `Публикация ${audience}`, audience, moduleId, doc });
    const state = await solutionEditorState(author, { number: created.number });
    const result = await publishSolution(publisher, { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: true });
    expect(result, audience).toMatchObject({ status: 'published' });
    const versions = await pools.root.query(`select state from hdk_article_versions where article_id = $1`, [created.articleId]);
    expect(versions.rows).toEqual([{ state: 'published' }]);
  }
  // В Справке (публичное пространство) публикующий черновик сразу не публикует: правило не "один шаг с
  // самопубликацией", база отклоняет переход черновика в опубликованные.
  // Публикующий Справки с вехи K2 Customer Care: agent_l2 там рецензент (ТЗ 18.5, решение 0211).
  const helpPublisher = (await staffWithRole('care')).actor;
  const help = await versionIn('draft', { space: 'help' });
  expect(await moved(helpPublisher, help.versionId, 'published')).toBe(false);
  // Перевод проходит те же состояния, но второй человек ему не нужен (18.7, строка 4336): и в Справке.
  const helpUz = await versionIn('draft', { space: 'help', locale: 'uz' });
  expect(await moved(helpPublisher, helpUz.versionId, 'published')).toBe(true);
});
