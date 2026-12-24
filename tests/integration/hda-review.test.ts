import { afterEach, beforeEach, expect, test } from 'vitest';
import { processEvents } from '@/modules/hdc/api';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { aiAnswerFlag, aiReviewList, flagAiAnswer, reviewAiAnswer } from '@/modules/hda/api/review';
import { aiHandoff, postAiMessage } from '@/modules/hdt/api/ai';
import { createTicket, getAgentTicket, getTicket, listQueue, postStaffMessage, queueCounts, reopenTicket, replyToTicket } from '@/modules/hdt/api';
import { aiFeedback } from '@/modules/hdt/api/ai-feedback';
import { reopenAfterAiThanks } from '@/modules/hdt/api/ai-messages';
import { ticketsMinute } from '@/modules/hdt/api/jobs';
import { handleRuleEvent, newRuleRun } from '@/modules/hdw/api/engine';
import { saveRule, setRuleEnabled } from '@/modules/hdw/api/rules';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Очереди "После AI" и "AI ответил, клиент молчит", отметка неверных ответов и правило на передачу (план M5b, задача
// 8; FR-AG-19, FR-AI-16, решение 19). Отметку ставит сотрудник с правом записи, она пишется в журнал аудита; клиент
// отметок не видит; сотрудник не меняет в строке журнала вызовов ничего, кроме отметки и итога разбора.

const SYSTEM = { type: 'system', job: 'ai.first_line' } as const;
const ARTICLE = '01900000-0000-7000-8000-0000000000a1';
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb)`);
  await pools.root.query(`delete from hdc_rate_limits`);
});
afterEach(() => setJobQueueForTests(null));

const idOf = (number: number) => pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number]).then((r) => r.rows[0].ticket_id as string);
async function portalTicket(description = 'При печати накладной выходит пустой лист') {
  const { number } = await createTicket(await clientCtx(f.aUser), { description, type: 'bug', impact: 'minor', locale: 'ru' });
  return { number, ticketId: await idOf(number) };
}
/** Ответ помощника с решением и строка журнала вызова первой линии с решением кода, как пишет задача первой линии. */
async function answered() {
  const t = await portalTicket();
  const messageId = await postAiMessage(SYSTEM, { ticketId: t.ticketId, payload: { kind: 'answer', introId: 'likely_solution', articleId: ARTICLE, articleNumber: 7, locale: 'ru' } });
  const runId = (
    await pools.root.query(`insert into hda_runs (org_id, purpose, model, outcome, ticket_id, user_id, decision, solution_id) values ($1, 'first_line', 'stub-model', 'ok', $2, $3, 'answer', $4) returning run_id`, [
      f.orgA.orgId,
      t.ticketId,
      f.aUser.userId,
      ARTICLE,
    ])
  ).rows[0].run_id as string;
  return { ...t, messageId, runId };
}
const queue = async (key: string) => (await listQueue(staffCtx(f.l1), { queue: key })).items;

test('очереди решения 19: "После AI" с причиной и счётчиком, "AI ответил, клиент молчит" без счётчика', async () => {
  const waiting = await answered();
  const handed = await portalTicket('Отчёт по продажам не строится');
  await aiHandoff(SYSTEM, { ticketId: handed.ticketId, reason: 'restricted_topic', questionIds: [] });
  const replied = await portalTicket('Не открывается касса');
  await aiHandoff(SYSTEM, { ticketId: replied.ticketId, reason: 'no_solution', questionIds: [] });
  const l1 = staffCtx(f.l1);
  const view = await getAgentTicket(l1, replied.number);
  await postStaffMessage(l1, { number: replied.number, body: 'Смотрю', internal: false, seenVersion: view!.version });
  const plain = await portalTicket('Обычное обращение');
  await pools.root.query(`update hdt_tickets set ai_state = 'none' where ticket_id = $1`, [plain.ticketId]);

  const after = await queue('after_ai');
  expect(after.map((r) => r.number)).toEqual([handed.number]);
  expect(after[0]!.aiHandoffReason).toBe('restricted_topic');
  // Переданное помощником одновременно стоит в "Новых" первой линии.
  expect((await queue('new')).map((r) => r.number)).toContain(handed.number);
  expect((await queue('ai_waiting')).map((r) => r.number)).toEqual([waiting.number]);
  const counts = await queueCounts(l1);
  expect(counts.after_ai).toBe(1);
  expect(counts.ai_waiting).toBeNull();
});

test('отметка "неверно": сотрудник с правом записи, причина из списка, журнал аудита; product и клиент не могут', async () => {
  const a = await answered();
  const product = staffCtx(await staffWithRole('product'));
  await expect(flagAiAnswer(product, { messageId: a.messageId, reason: 'wrong_solution', comment: '' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(flagAiAnswer(staffCtx(f.l1), { messageId: a.messageId, reason: 'nonsense', comment: '' })).rejects.toMatchObject({ code: 'invalid_input' });
  await flagAiAnswer(staffCtx(f.l1), { messageId: a.messageId, reason: 'wrong_solution', comment: 'Решение про другой склад' });
  const run = (await pools.root.query(`select flagged_by, flag_reason, flag_comment, flagged_on from hda_runs where run_id = $1`, [a.runId])).rows[0];
  expect(run).toMatchObject({ flagged_by: f.l1.userId, flag_reason: 'wrong_solution', flag_comment: 'Решение про другой склад' });
  expect(run.flagged_on).not.toBeNull();
  const audit = (await pools.root.query(`select actor_id, diff from hdc_audit_log where action = 'ticket.ai_answer_flagged' and object_id = $1`, [a.ticketId])).rows;
  expect(audit).toEqual([{ actor_id: f.l1.userId, diff: { runId: a.runId, reason: 'wrong_solution' } }]);
  // Клиент не видит ни журнала вызовов, ни отметки в обращении.
  expect((await asActor(pools.app, f.aUser.actor, (c) => c.query(`select * from hda_runs`))).rowCount).toBe(0);
  expect(JSON.stringify(await getTicket(await clientCtx(f.aUser), a.number))).not.toContain('wrong_solution');
  // Сотрудник меняет в строке журнала только отметку и итог разбора.
  const tryUpdate = (sql: string, params: unknown[]) => asActor(pools.app, f.l1.actor, (c) => c.query(sql, params)).then((r) => r.rowCount, (e: Error) => e.message);
  expect(await tryUpdate(`update hda_runs set cost_usd = 1 where run_id = $1`, [a.runId])).toMatch(/только отметку/);
  expect(await tryUpdate(`update hda_runs set flagged_by = $2 where run_id = $1`, [a.runId, f.care.userId])).toMatch(/от своего имени/);
  expect(await tryUpdate(`update hda_runs set review_result = 'no_change' where run_id = $1`, [a.runId])).toMatch(/итог разбора/);
  expect((await pools.root.query(`select cost_usd::float as c, flagged_by, review_result from hda_runs where run_id = $1`, [a.runId])).rows[0]).toEqual({ c: 0, flagged_by: f.l1.userId, review_result: null });
  // Сообщение не помощника отметить нельзя.
  const clientMessage = (await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body) values ($1, $2, $3, 'client', 'текст') returning message_id`, [f.orgA.orgId, a.ticketId, f.aUser.userId])).rows[0].message_id;
  await expect(flagAiAnswer(staffCtx(f.l1), { messageId: clientMessage, reason: 'wrong_solution', comment: '' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('/agent/ai-review: отмеченные, ответы в обращениях с оценкой ниже 4, выборка; итог разбора пишется в журнал', async () => {
  const flagged = await answered();
  await flagAiAnswer(staffCtx(f.l1), { messageId: flagged.messageId, reason: 'should_handoff', comment: '' });
  const low = await answered();
  await pools.root.query(`update hdt_tickets set csat_score = 2 where ticket_id = $1`, [low.ticketId]);
  const plain = await answered();
  const list = (name: string, input: Record<string, unknown> = {}) => aiReviewList(staffCtx(f.l1), { list: name, ...input });
  const flaggedList = await list('flagged');
  expect(flaggedList.rows.map((r) => r.number)).toEqual([flagged.number]);
  expect(flaggedList.rows[0]).toMatchObject({ flagReason: 'should_handoff', solutionId: ARTICLE });
  const lowList = await list('low_rated');
  expect(lowList.rows.map((r) => r.number)).toEqual([low.number]);
  expect(lowList.rows[0]!.rating).toBe(2);
  // HDA2, У6 (решение 0568): вызов не повторяется в двух списках. Отмеченный и с низкой оценкой в выборке не стоят.
  expect((await list('sample')).rows.map((r) => r.number)).toEqual([plain.number]);

  await expect(reviewAiAnswer(staffCtx(f.l1), { runId: flagged.runId, result: 'solution_fixed', expected: null })).rejects.toMatchObject({ code: 'forbidden' });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  await expect(reviewAiAnswer(l2, { runId: flagged.runId, result: 'anything', expected: null })).rejects.toMatchObject({ code: 'invalid_input' });
  await reviewAiAnswer(l2, { runId: flagged.runId, result: 'solution_fixed', expected: null });
  // HDA2, Б10 (решение 0568): второй сотрудник видел строку неразобранной: его итог не перезаписывает первый.
  await expect(reviewAiAnswer(l2, { runId: flagged.runId, result: 'no_change', expected: null })).rejects.toMatchObject({ code: 'conflict' });
  expect((await pools.root.query(`select review_result from hda_runs where run_id = $1`, [flagged.runId])).rows[0].review_result).toBe('solution_fixed');
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'ticket.ai_answer_reviewed'`)).rowCount).toBe(1);
  // Разобранный уходит из списка "не разобрано" (по умолчанию) и остаётся в "все" (HDA1, часть Д).
  expect((await aiReviewList(l2)).rows).toEqual([]);
  expect((await aiReviewList(l2, { scope: 'all' })).rows[0]!.reviewResult).toBe('solution_fixed');
  await expect(aiReviewList({ actor: f.aUser.actor } as never)).rejects.toMatchObject({ code: 'forbidden' });
});

test('правило на событие "AI передал обращение" с условием "причина передачи": обязательная тема уходит в care', async () => {
  const admin = staffCtx(f.adminStaff);
  const { ruleId } = await saveRule(admin, {
    name: 'Обязательные темы в care',
    event: 'ai_handoff',
    conditions: { match: 'all', items: [{ field: 'ai_reason', op: 'is', values: ['restricted_topic'] }] },
    actions: [{ action: 'set_queue', queue: 'care' }],
    isStop: false,
  });
  await setRuleEnabled(admin, { ruleId, enabled: true });
  const topic = await portalTicket('Хотим расторгнуть договор');
  await aiHandoff(SYSTEM, { ticketId: topic.ticketId, reason: 'restricted_topic', questionIds: [] });
  const other = await portalTicket('Не печатается накладная');
  await aiHandoff(SYSTEM, { ticketId: other.ticketId, reason: 'no_solution', questionIds: [] });
  const run = newRuleRun();
  await processEvents({ type: 'system', job: 'automation.process' }, (tx, event) => handleRuleEvent(tx, event, run));
  const queues = (await pools.root.query(`select ticket_id, queue from hdt_tickets where ticket_id = any($1)`, [[topic.ticketId, other.ticketId]])).rows;
  expect(Object.fromEntries(queues.map((r) => [r.ticket_id, r.queue]))).toEqual({ [topic.ticketId]: 'care', [other.ticketId]: 'l1' });
  expect((await pools.root.query(`select result from hdw_rule_runs where rule_id = $1`, [ruleId])).rows.map((r) => r.result)).toEqual(['applied']);
});

// --- Независимая проверка M5b, находка I3 и замечание M3 ---

const aiRow = (ticketId: string) =>
  pools.root.query(`select status, ai_state, ai_handoff_reason, queue, assignee_id, first_responded_on, ai_handoff_on from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);
async function helped() {
  const a = await answered();
  const ctx = await clientCtx(f.aUser);
  expect(await aiFeedback(ctx, { number: a.number, messageId: a.messageId, choice: 'helped' })).toBe('helped');
  return { ...a, ctx };
}
async function expectAfterAi(ticketId: string, number: number) {
  expect(await aiRow(ticketId)).toMatchObject({ status: 'in_progress', ai_state: 'handed_off', ai_handoff_reason: 'not_helped', queue: 'l1', assignee_id: null, first_responded_on: null });
  expect((await aiRow(ticketId)).ai_handoff_on).not.toBeNull();
  expect((await queue('after_ai')).map((r) => r.number)).toContain(number);
  expect((await pools.root.query(`select diff from hdc_audit_log where object_id = $1 and action = 'ticket.ai_handoff'`, [ticketId])).rows).toEqual([{ diff: { reason: 'not_helped', from: 'resolved_by_ai' } }]);
}

test('находка I3: ответ клиента после "Помогло" ставит обращение в "После AI"', async () => {
  const a = await helped();
  await replyToTicket(a.ctx, { number: a.number, body: 'Нет, ошибка снова появилась' });
  await expectAfterAi(a.ticketId, a.number);
});

test('находка I3: "Открыть заново" после "Помогло" ставит обращение в "После AI"', async () => {
  const a = await helped();
  await reopenTicket(a.ctx, { number: a.number });
  await expectAfterAi(a.ticketId, a.number);
});

test('находка I3: "не благодарность" по ответу модели после "Помогло" ставит обращение в "После AI"', async () => {
  const a = await helped();
  await replyToTicket(a.ctx, { number: a.number, body: 'Спасибо' });
  expect((await aiRow(a.ticketId)).status).toBe('resolved');
  const thanks = (await pools.root.query(`select message_id from hdt_ticket_messages where ticket_id = $1 and is_thanks`, [a.ticketId])).rows[0].message_id as string;
  expect(await reopenAfterAiThanks({ type: 'system', job: 'ai.thanks' }, thanks)).toBe(true);
  await expectAfterAi(a.ticketId, a.number);
});

test('замечание M3: помощник молчит 90 секунд после ответа клиента - обращение в "После AI"', async () => {
  const silent = await answered();
  const fresh = await answered();
  const ctx = await clientCtx(f.aUser);
  await replyToTicket(ctx, { number: silent.number, body: 'Не помогло, ошибка та же' });
  await replyToTicket(ctx, { number: fresh.number, body: 'Не помогло, ошибка та же' });
  // Фоновый процесс остановлен: помощник не ответил и не передал. Время сдвигается мимо триггеров.
  await pools.root.query(
    `begin; set local session_replication_role = replica;
     update hdt_ticket_messages set created_on = created_on - interval '120 seconds' where ticket_id = '${silent.ticketId}';
     update hdt_tickets set last_client_message_on = now() - interval '91 seconds' where ticket_id = '${silent.ticketId}'; commit`,
  );
  expect(await aiRow(silent.ticketId)).toMatchObject({ status: 'in_progress', ai_state: 'active' });
  const after = (await queue('after_ai')).map((r) => r.number);
  expect(after).toContain(silent.number);
  expect(after).not.toContain(fresh.number);
});

test('находка I3: переход в "После AI" не прошёл после действия клиента - его делает задача раз в минуту', async () => {
  const a = await helped();
  // Как будто система упала между ответом клиента и своим шагом: статус уже "В работе", состояние ещё resolved_by_ai.
  await pools.root.query(`begin; set local session_replication_role = replica; update hdt_tickets set status = 'in_progress', resolved_on = null where ticket_id = '${a.ticketId}'; commit`);
  // До задачи обращение уже видно в "После AI".
  expect((await queue('after_ai')).map((r) => r.number)).toContain(a.number);
  await ticketsMinute({ type: 'system', job: 'tickets.minute' });
  await expectAfterAi(a.ticketId, a.number);
});

// HDA1, часть Д (решение 0564; находка У5): повторная отметка не перезаписывает первую, у ответа видна текущая отметка.
test('отметка "неверно" одна: повтор отклоняется conflict, первая причина и автор остаются; текущая отметка читается', async () => {
  const a = await answered();
  expect(await aiAnswerFlag(staffCtx(f.l1), { messageId: a.messageId })).toBeNull();
  await flagAiAnswer(staffCtx(f.l1), { messageId: a.messageId, reason: 'wrong_solution', comment: '' });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  await expect(flagAiAnswer(l2, { messageId: a.messageId, reason: 'other', comment: 'другое' })).rejects.toMatchObject({ code: 'conflict' });
  expect((await pools.root.query(`select flagged_by, flag_reason from hda_runs where run_id = $1`, [a.runId])).rows[0]).toEqual({ flagged_by: f.l1.userId, flag_reason: 'wrong_solution' });
  expect(await aiAnswerFlag(l2, { messageId: a.messageId })).toMatchObject({ reason: 'wrong_solution', flaggedOn: expect.any(Date), byMe: false });
  expect(await aiAnswerFlag(staffCtx(f.l1), { messageId: a.messageId })).toMatchObject({ byMe: true });
  await expect(aiAnswerFlag({ actor: f.aUser.actor } as never, { messageId: a.messageId })).rejects.toMatchObject({ code: 'forbidden' });
});

// HDA1, часть Д (находка Б8): разбор по умолчанию показывает неразобранные, старые не выпадают; листание курсором.
test('разбор ответов AI: неразобранные по умолчанию, листание курсором before', async () => {
  const first = await answered();
  const second = await answered();
  for (const a of [first, second]) await flagAiAnswer(staffCtx(f.l1), { messageId: a.messageId, reason: 'wrong_solution', comment: '' });
  await pools.root.query(`update hda_runs set flagged_on = now() - interval '1 day' where run_id = $1`, [first.runId]);
  const page1 = await aiReviewList(staffCtx(f.l1), { limit: 1 });
  expect(page1.rows.map((r) => r.number)).toEqual([second.number]);
  expect(page1.nextBefore).not.toBeNull();
  const page2 = await aiReviewList(staffCtx(f.l1), { limit: 1, before: page1.nextBefore! });
  expect(page2.rows.map((r) => r.number)).toEqual([first.number]);
  await expect(aiReviewList(staffCtx(f.l1), { scope: 'nonsense' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(aiReviewList(staffCtx(f.l1), { list: 'nonsense' })).rejects.toMatchObject({ code: 'invalid_input' });
});

// HDA2, У6 (решение 0568): у каждого списка свой курсор; в строке вид ответа, уверенность, что было после ответа и
// ссылка на сообщение помощника.
test('разбор ответов AI: курсор у выборки и оценок, вид ответа, уверенность, причина передачи, сообщение', async () => {
  const older = await answered();
  const newer = await answered();
  await pools.root.query(`update hda_runs set created_on = now() - interval '1 day', confidence = 0.42 where run_id = $1`, [older.runId]);
  await pools.root.query(`update hda_runs set confidence = 0.9 where run_id = $1`, [newer.runId]);
  await aiHandoff(SYSTEM, { ticketId: older.ticketId, reason: 'not_helped', questionIds: [] });
  const l1 = staffCtx(f.l1);
  const page1 = await aiReviewList(l1, { list: 'sample', limit: 1 });
  expect(page1.rows.map((r) => r.number)).toEqual([newer.number]);
  expect(page1.rows[0]).toMatchObject({ decision: 'answer', confidence: 0.9, handoffReason: null, messageId: newer.messageId });
  const page2 = await aiReviewList(l1, { list: 'sample', limit: 1, before: page1.nextBefore! });
  expect(page2.rows.map((r) => r.number)).toEqual([older.number]);
  expect(page2.rows[0]).toMatchObject({ confidence: 0.42, handoffReason: 'not_helped', messageId: older.messageId });
  // Курсор оценок свой: те же два обращения с оценкой 2 листаются по одному.
  await pools.root.query(`update hdt_tickets set csat_score = 2 where ticket_id = any($1)`, [[older.ticketId, newer.ticketId]]);
  const low1 = await aiReviewList(l1, { list: 'low_rated', limit: 1 });
  expect(low1.rows.map((r) => r.number)).toEqual([newer.number]);
  const low2 = await aiReviewList(l1, { list: 'low_rated', limit: 1, before: low1.nextBefore! });
  expect(low2.rows.map((r) => r.number)).toEqual([older.number]);
  expect((await aiReviewList(l1, { list: 'sample' })).rows).toEqual([]);
});

test('Разбор. Фильтры и поиск действуют до листания, итоги охватывают весь выбранный список', async () => {
  const one = await answered();
  const two = await answered();
  const l1 = staffCtx(f.l1);
  await flagAiAnswer(l1, {messageId:one.messageId,reason:'should_handoff',comment:'Приоритет доставки'});
  await flagAiAnswer(l1, {messageId:two.messageId,reason:'wrong_solution'});
  await pools.root.query('update hdt_tickets set title = $1 where ticket_id = $2', ['Пересчёт склада', two.ticketId]);
  await reviewAiAnswer(staffCtx(await staffWithRole('agent_l2')), {runId:one.runId, expected:null, result:'threshold_raised'});
  const result = await aiReviewList(l1, {scope:'all',limit:1});
  expect(result.totals).toEqual({open:1,threshold_raised:1,solution_fixed:0,no_change:0});
  expect(result.nextBefore).toBeTruthy();
  const page = await aiReviewList(l1, {scope:'all',limit:1,before:result.nextBefore});
  expect(page.nextBefore).toBeNull();
  expect(page.totals).toEqual(result.totals);
  expect(page.rows[0]?.runId).not.toBe(result.rows[0]?.runId);
  expect((await aiReviewList(l1,{q:'склада'})).rows[0]).toMatchObject({number:two.number,title:'Пересчёт склада',solutionNumber:7});
  expect((await aiReviewList(l1,{q:'SUP-'+two.number})).rows.map(r=>r.runId)).toEqual([two.runId]);
  expect((await aiReviewList(l1,{q:'доставки',scope:'reviewed'})).rows.map(r=>r.number)).toEqual([one.number]);
  expect((await aiReviewList(l1,{reason:'should_handoff',scope:'threshold_raised'})).rows.map(r=>r.number)).toEqual([one.number]);
  expect((await aiReviewList(l1,{decision:'clarify'})).rows).toHaveLength(0);
  expect((await aiReviewList(l1,{reason:'wrong_solution'})).totals.threshold_raised).toBe(0);
  await expect(aiReviewList(l1,{before:'2026-22-33T00:00:00Z,'+one.runId})).rejects.toMatchObject({code:'invalid_input'});
});
