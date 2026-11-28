import { beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { canSeeCodeKnowledgeMetrics, codeKnowledgeMetricsRange } from '@/modules/hda/api/code-knowledge';
import { agentDraftStats, approvedShare } from '@/modules/hdk/api/agent-stats';
import { createSolutionDraftFromAgentTx } from '@/modules/hdk/api/from-agent';
import { agentProblemDraftStats, createProblemDraftFromAgentTx } from '@/modules/hdp/api/agent-drafts';
import { acceptProblemDraft, rejectProblemDraft } from '@/modules/hdp/api/problems';
import { createProblemDraft } from '@/modules/hdp/api/translate-jobs';
import { agentNoteCounts } from '@/modules/hdt/api/agent-notes';
import { rootWithoutTriggers, seedAgentToken, type SeededToken } from './helpers/agent';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { seedCodeCatalog } from './helpers/code';
import { pools, system } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Блок "AI-сотрудник" на странице показателей (волна 9, задача 3; FR-MET-11, FR-CODE-15; план W9, решения 8-10). Числа
// на наборе с известным ответом: заметки по видам, черновики решений и черновики известных проблем (создано,
// утверждено, отклонено, ждёт), доля утверждённых от всех черновиков периода, числа знаний из кода за период страницы.

const DAY = 86_400_000;
const TO = new Date(Date.now() + 3_600_000);
const FROM = new Date(TO.getTime() - 7 * DAY);
const IN = () => new Date(TO.getTime() - 3 * DAY).toISOString();
const OUT = () => new Date(FROM.getTime() - 2 * DAY).toISOString();
const range = { from: FROM, to: TO };

let f: Fixture;
let token: SeededToken;
let l2: StaffContext;

beforeEach(async () => {
  f = await seedTwoOrgs();
  token = await seedAgentToken({ tools: ['draft_solution', 'draft_known_problem', 'add_internal_note'] });
  l2 = staffCtx(await staffWithRole('agent_l2'));
});

async function note(kind: 'note' | 'handoff_memo' | 'code_analysis', on: string) {
  await rootWithoutTriggers(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, source, agent_note_kind, created_on, modified_on)
     values ($1, $2, $3, 'agent', 'Заметка', true, 'staff', $4, $5, $5)`,
    [f.orgA.orgId, f.tickets.aOrg.ticketId, token.userId, kind, on],
  );
}

const solutionDraft = (title: string, revisesArticleId: string | null = null) =>
  withActor(token.actor, (tx) => createSolutionDraftFromAgentTx(tx, token.actor, { title, body: 'Шаг один', locale: 'ru', moduleId: null, revisesArticleId, sources: [] }));
const problemDraft = (title: string) => withActor(token.actor, (tx) => createProblemDraftFromAgentTx(tx, token.actor, { internalTitle: title, description: '', signature: null, proposals: [] }));
const publish = (articleId: string) =>
  rootWithoutTriggers(`update hdk_article_translations set published_version_id = draft_version_id, draft_version_id = null where article_id = $1`, [articleId]);
const archive = (articleId: string) => rootWithoutTriggers(`update hdk_articles set status = 'archived', archived_on = now() where article_id = $1`, [articleId]);
const createdOn = (table: 'hdk_articles' | 'hdp_problems', id: string, on: string) =>
  rootWithoutTriggers(`update ${table} set created_on = $2 where ${table === 'hdk_articles' ? 'article_id' : 'problem_id'} = $1`, [id, on]);

test('notes are counted by kind within the period only; manual recount over 30 records matches', async () => {
  const kinds = ['note', 'handoff_memo', 'code_analysis'] as const;
  const expected = { note: 0, handoff_memo: 0, code_analysis: 0 };
  for (let i = 0; i < 30; i++) {
    const kind = kinds[(i * 7) % 3]!;
    const inside = i % 4 !== 0;
    await note(kind, inside ? IN() : OUT());
    if (inside) expected[kind] += 1;
  }
  // Сообщение сотрудника и заметка на границе периода (to не входит) не считаются.
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, source) values ($1, $2, $3, 'staff', 'Ответ', true, 'staff')`, [
    f.orgA.orgId,
    f.tickets.aOrg.ticketId,
    f.l1.userId,
  ]);
  await note('note', TO.toISOString());
  const counts = await agentNoteCounts(l2, range);
  expect(counts).toEqual(expected);
  expect(counts.note + counts.handoff_memo + counts.code_analysis).toBe(22);
  // Анализы по коду первой линии не видны по политике (миграция 0123): блок показывает их только ролям знаний из кода.
  expect(await agentNoteCounts(staffCtx(f.l1), range)).toEqual({ ...expected, code_analysis: 0 });
});

test('solution drafts: published counts as approved, archived without publication as rejected, others waiting', async () => {
  const approved = await solutionDraft('Опубликован');
  await publish(approved.articleId);
  const publishedThenArchived = await solutionDraft('Опубликован и в архиве');
  await publish(publishedThenArchived.articleId);
  await archive(publishedThenArchived.articleId);
  const revision = await solutionDraft('Правка', approved.articleId);
  await publish(revision.articleId);
  const rejected = await solutionDraft('Отклонён');
  await archive(rejected.articleId);
  await solutionDraft('Ждёт');
  const old = await solutionDraft('Старый');
  await publish(old.articleId);
  await createdOn('hdk_articles', old.articleId, OUT());
  // Решение сотрудника не черновик AI-сотрудника.
  await pools.root.query(`insert into hdk_articles (original_locale) values ('ru')`);
  expect(await agentDraftStats(staffCtx(f.l1), range)).toEqual({ created: 5, approved: 3, rejected: 1, waiting: 1 });
});

test('problem drafts: accepted, rejected and waiting by draft_outcome, spike drafts are not counted', async () => {
  const accepted = await problemDraft('Принят');
  const rejected = await problemDraft('Отклонён');
  await problemDraft('Ждёт');
  const old = await problemDraft('Старый');
  await createdOn('hdp_problems', old.problemId, OUT());
  await acceptProblemDraft(l2, { number: accepted.number });
  await rejectProblemDraft(l2, { number: rejected.number, reason: 'Нет' });
  const spike = await createProblemDraft(system, { internalTitle: 'Всплеск', signature: 'c'.repeat(32), ticketIds: [] });
  await acceptProblemDraft(l2, { number: spike.number });
  const rows = (await pools.root.query(`select internal_title, status, is_agent_draft, draft_outcome from hdp_problems order by internal_title`)).rows;
  expect(rows).toEqual([
    { internal_title: 'Всплеск', status: 'investigating', is_agent_draft: false, draft_outcome: 'accepted' },
    { internal_title: 'Ждёт', status: 'draft', is_agent_draft: true, draft_outcome: null },
    { internal_title: 'Отклонён', status: 'closed', is_agent_draft: true, draft_outcome: 'rejected' },
    { internal_title: 'Принят', status: 'investigating', is_agent_draft: true, draft_outcome: 'accepted' },
    { internal_title: 'Старый', status: 'draft', is_agent_draft: true, draft_outcome: null },
  ]);
  // Принятая и потом закрытая проблема остаётся принятой; отклонённая закрыта, но не утверждена.
  await pools.root.query(`update hdp_problems set status = 'closed' where number = $1`, [accepted.number]);
  expect(await agentProblemDraftStats(staffCtx(f.l1), range)).toEqual({ created: 3, approved: 1, rejected: 1, waiting: 1 });
});

test('approved share is approved over all drafts of the period', async () => {
  expect(approvedShare([{ created: 5, approved: 3 }, { created: 3, approved: 1 }])).toBe(50);
  expect(approvedShare([{ created: 3, approved: 1 }])).toBeCloseTo(33.333, 2);
  expect(approvedShare([{ created: 0, approved: 0 }])).toBeNull();
  const sol = await solutionDraft('Опубликован');
  await publish(sol.articleId);
  await solutionDraft('Ждёт');
  const problem = await problemDraft('Принят');
  await acceptProblemDraft(l2, { number: problem.number });
  await problemDraft('Ждёт');
  const staff = staffCtx(f.l1);
  expect(approvedShare([await agentDraftStats(staff, range), await agentProblemDraftStats(staff, range)])).toBe(50);
});

test('code knowledge numbers follow the page period and are hidden for agent_l1', async () => {
  const codeToken = await seedAgentToken();
  const catalog = await seedCodeCatalog(codeToken.tokenId, { approvedBy: l2.user.id });
  await rootWithoutTriggers(`update hdt_tickets set error_signature = $2, created_on = $3 where ticket_id = $1`, [f.tickets.aOrg.ticketId, catalog.approvedSignature, IN()]);
  await rootWithoutTriggers(`update hdt_tickets set error_signature = repeat('9', 32), created_on = $2 where ticket_id = $1`, [f.tickets.bOrg.ticketId, IN()]);
  await rootWithoutTriggers(`update hdt_tickets set error_signature = $2, created_on = $3 where ticket_id = $1`, [f.tickets.aMine.ticketId, catalog.approvedSignature, OUT()]);
  await rootWithoutTriggers(`insert into hdk_articles (original_locale, code_entry_id, created_on, modified_on) values ('ru', $1, $2, $2), ('ru', $1, $3, $3)`, [catalog.approvedId, IN(), OUT()]);
  expect(await codeKnowledgeMetricsRange(l2, range)).toEqual({ withSignature: 2, fromTemplate: 1, solutionsFromEntries: 1 });
  expect(canSeeCodeKnowledgeMetrics(l2)).toBe(true);
  expect(canSeeCodeKnowledgeMetrics(staffCtx(f.l1))).toBe(false);
  await expect(codeKnowledgeMetricsRange(staffCtx(f.l1), range)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(codeKnowledgeMetricsRange(staffCtx(await staffWithRole('product')), range)).rejects.toMatchObject({ code: 'forbidden' });
});

test('client actor is refused; a range longer than a year or reversed is invalid', async () => {
  const client = (await clientCtx(f.aUser)) as unknown as StaffContext;
  for (const call of [agentNoteCounts, agentDraftStats, agentProblemDraftStats, codeKnowledgeMetricsRange])
    await expect(call(client, range)).rejects.toMatchObject({ code: 'forbidden' });
  const staff = staffCtx(f.care);
  const long = { from: new Date(TO.getTime() - 400 * DAY), to: TO };
  for (const call of [agentNoteCounts, agentDraftStats, agentProblemDraftStats, codeKnowledgeMetricsRange]) {
    await expect(call(staff, long)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(call(staff, { from: TO, to: FROM })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(call(staff, { from: 'x', to: TO })).rejects.toMatchObject({ code: 'invalid_input' });
  }
});
