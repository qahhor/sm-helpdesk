import { afterEach, beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { addReviewComment, decideReview, FLOW_NOTICE_KINDS, flowNoticePath, reviewOf, submitForReview } from '@/modules/hdk/api/approval';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { decideTx } from '@/modules/hdk/core/approval';
import { dispatchOutbox } from '@/modules/hdn/api/outbox';
import { NOTIFICATION_KINDS } from '@/modules/hdn/schema';
import { createMemoryEmailProvider } from '@/modules/hdn/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';

// Веха K2, задача 6 (ТЗ 18.6 SK1 шаг 4: "Рецензент получает уведомление и задачу"; SK7; решение 19 плана K2): каждое
// событие согласования доходит до адресата в колокольчике той же транзакцией; о своём действии не уведомляют; письмо
// только если его включило правило пространства (по умолчанию нет).

type Member = Awaited<ReturnType<typeof staffWithRole>>;
const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const READY = { version: 1 as const, blocks: [p('pwhat00001', 'Остаток не списывается'), { type: 'step' as const, attrs: { id: 'step000001' }, content: [p('step000001p', 'Откройте Склад')] }] };

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

const spaceId = async (code: string) => (await pools.root.query(`select space_id from hdk_spaces where code = $1`, [code])).rows[0].space_id as string;
const bell = (userId: string) =>
  pools.root.query(`select kind, payload from hdn_notifications where user_id = $1 order by created_on, notification_id`, [userId]).then((r) => r.rows as { kind: string; payload: { number: number } }[]);

async function member(role: Parameters<typeof staffWithRole>[0], level?: number): Promise<Member> {
  const m = await staffWithRole(role);
  if (level !== undefined) for (const code of ['help', 'clients']) await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, $3)`, [await spaceId(code), m.userId, level]);
  return m;
}

async function submitted(author: Member, reviewer: Member, spaceCode: 'clients' | 'help' = 'clients') {
  const d = await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток не списывается', audience: 'clients', moduleId, spaceCode, doc: READY });
  const state = await solutionEditorState(staffCtx(author), { number: d.number });
  await submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: state!.current.revision, reviewerId: reviewer.userId });
  const reviewId = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews.at(-1)!.reviewId;
  return { ...d, reviewId };
}

test('each flow event notifies its addressee in the same transaction', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const care = await member('care');
  // Справка в два шага: запрос рецензенту, следующий шаг Customer Care, утверждение автору.
  const help = await submitted(author, reviewer, 'help');
  expect(await bell(reviewer.userId)).toEqual([{ kind: 'kb_review_requested', payload: { number: help.number, locale: 'ru' } }]);
  await decideReview(staffCtx(reviewer), { reviewId: help.reviewId, decision: 'approve', nextReviewerId: care.userId });
  expect(await bell(care.userId)).toEqual([{ kind: 'kb_review_requested', payload: { number: help.number, locale: 'ru' } }]);
  const second = (await reviewOf(staffCtx(care), { number: help.number }))!.reviews.find((r) => r.step === 2)!;
  await decideReview(staffCtx(care), { reviewId: second.reviewId, decision: 'approve', customerDataChecked: true });
  expect(await bell(author.userId)).toEqual([{ kind: 'kb_review_approved', payload: { number: help.number, locale: 'ru' } }]);
  // Возврат автору.
  const clients = await submitted(author, reviewer);
  await addReviewComment(staffCtx(reviewer), { number: clients.number, versionId: clients.versionId, blockId: 'step000001', body: 'Какой раздел?' });
  await decideReview(staffCtx(reviewer), { reviewId: clients.reviewId, decision: 'return' });
  expect((await bell(author.userId)).at(-1)).toEqual({ kind: 'kb_review_returned', payload: { number: clients.number, locale: 'ru' } });
  // Откат решения не оставляет уведомления.
  const again = await submitted(author, reviewer);
  const before = (await bell(author.userId)).length;
  await expect(
    withActor(reviewer.actor, async (tx) => {
      await decideTx(tx, { reviewId: again.reviewId, decision: 'approve', userId: reviewer.userId });
      throw new Error('откат');
    }),
  ).rejects.toThrow(/откат/);
  expect(await bell(author.userId)).toHaveLength(before);
  // Писем по умолчанию нет: правило пространства их не включало.
  expect((await pools.root.query(`select count(*)::int as n from hdn_outbox where template = 'staff_kb_flow'`)).rows[0].n).toBe(0);
});

test('no notification about one own action', async () => {
  // Публикующий в "Для клиентов" (self_publish true) отправляет на проверку себе и сам утверждает: колокольчик пуст.
  const care = await member('care');
  const d = await submitted(care, care);
  expect(await bell(care.userId)).toEqual([]);
  await decideReview(staffCtx(care), { reviewId: d.reviewId, decision: 'approve' });
  expect(await bell(care.userId)).toEqual([]);
});

test('letters go out only when the space policy asks for them', async () => {
  await pools.root.query(`update hdk_spaces set approval_policy = approval_policy || '{"notify_email": true}' where code = 'clients'`);
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const d = await submitted(author, reviewer);
  const mail = (await pools.root.query(`select recipient_user_id, payload from hdn_outbox where template = 'staff_kb_flow'`)).rows;
  expect(mail).toEqual([{ recipient_user_id: reviewer.userId, payload: expect.objectContaining({ event: 'review_requested', number: d.number, url: `/agent/kb/review/${d.number}?locale=ru` }) }]);
});

test('author without access to the space gets no bell and no letter', async () => {
  // W15, строка A2.2 (долг K2 B10): авторы версии и второй сотрудник получают событие согласования, только если в
  // момент события у них есть уровень 1 в пространстве статьи. Иначе название статьи ушло бы человеку без доступа.
  await pools.root.query(`update hdk_spaces set approval_policy = approval_policy || '{"notify_email": true}' where code = 'clients'`);
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const d = await submitted(author, reviewer);
  await addReviewComment(staffCtx(reviewer), { number: d.number, versionId: d.versionId, blockId: 'step000001', body: 'Какой раздел?' });
  // Автор потерял доступ к пространству (личный уровень 0), пока версия была на проверке.
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [await spaceId('clients'), author.userId]);
  await decideReview(staffCtx(reviewer), { reviewId: d.reviewId, decision: 'return' });
  expect(await bell(author.userId)).toEqual([]);
  expect((await pools.root.query(`select count(*)::int as n from hdn_outbox where template = 'staff_kb_flow' and recipient_user_id = $1`, [author.userId])).rows[0].n).toBe(0);
});

test('a queued letter is not sent to a recipient who lost access before dispatch', async () => {
  // Письмо ждёт в очереди: доступ получателя сверяется ещё раз перед отправкой (W15, строка A2.2).
  await pools.root.query(`update hdk_spaces set approval_policy = approval_policy || '{"notify_email": true}' where code = 'clients'`);
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const other = await member('agent_l1', 3);
  const lost = await submitted(author, reviewer);
  const kept = await submitted(author, other);
  const queued = (userId: string) => pools.root.query(`select status, payload from hdn_outbox where template = 'staff_kb_flow' and recipient_user_id = $1`, [userId]).then((r) => r.rows);
  expect(await queued(reviewer.userId)).toEqual([{ status: 'queued', payload: expect.objectContaining({ number: lost.number, title: 'Остаток не списывается' }) }]);
  // Первый рецензент потерял доступ к пространству до отправки, второй нет.
  await pools.root.query(`update hdk_space_members set level = 0 where space_id = $1 and user_id = $2`, [await spaceId('clients'), reviewer.userId]);
  const provider = createMemoryEmailProvider();
  expect(await dispatchOutbox({ type: 'system', job: 'outbox' }, new Date(Date.now() + 1000), provider)).toEqual({ sent: 1, failed: 0, skipped: 1 });
  expect(provider.sent.map((m) => m.message.subject).join('\n')).toContain(String(kept.number));
  expect(provider.sent).toHaveLength(1);
  expect(await queued(reviewer.userId)).toEqual([{ status: 'skipped', payload: expect.anything() }]);
  expect(await queued(other.userId)).toEqual([{ status: 'sent', payload: expect.anything() }]);
});

test('notification opens the review page or the editor', () => {
  // Каждый вид согласования есть в перечне уведомлений (ограничение hdn_notifications_c1 миграции 0166).
  for (const kind of FLOW_NOTICE_KINDS) expect(NOTIFICATION_KINDS).toContain(kind);
  expect(flowNoticePath('kb_review_requested', 12)).toBe('/agent/kb/review/12');
  expect(flowNoticePath('kb_follow_up_requested', 12)).toBe('/agent/kb/review/12');
  for (const kind of ['kb_review_returned', 'kb_review_approved', 'kb_schedule_stale', 'kb_verify_due', 'kb_verify_escalated'] as const) expect(flowNoticePath(kind, 12)).toBe('/agent/solutions/12');
  // Язык версии согласования: рецензент перевода попадает на рецензию этого языка (проверка K1-K2, F10).
  expect(flowNoticePath('kb_review_requested', 12, 'uz')).toBe('/agent/kb/review/12?locale=uz');
  expect(flowNoticePath('kb_review_returned', 12, 'en')).toBe('/agent/solutions/12?locale=en');
});

test('database accepts every kind of the list and refuses an unknown one', async () => {
  const someone = await member('agent_l1');
  for (const kind of NOTIFICATION_KINDS) await pools.root.query(`insert into hdn_notifications (user_id, kind, payload) values ($1, $2, '{}')`, [someone.userId, kind]);
  await expect(pools.root.query(`insert into hdn_notifications (user_id, kind, payload) values ($1, 'kb_unknown', '{}')`, [someone.userId])).rejects.toThrow(/hdn_notifications_c1/);
});
