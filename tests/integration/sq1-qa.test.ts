import { expect, test } from 'vitest';
import { getQaForm, getQaMetrics, saveQaReview } from '@/modules/hdt/api/qa';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Проверка ответов сотрудника по чек-листу (план SQ1, шаг SQ1-5; решение 0425, миграция 0374).

async function ticketWithReply(orgId: string, authorId: string, agentId: string, opts: { status?: string; csat?: number | null; internal?: boolean } = {}) {
  const row = (
    await pools.root.query(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, resolved_on, csat_score)
       values ($1, $2, 'bug', 'major', 'p2', 'org', 'Проверка QA', 'Описание', 'ru', 'portal', $3, now() - interval '1 hour', $4) returning ticket_id, number`,
      [orgId, authorId, opts.status ?? 'resolved', opts.csat ?? null],
    )
  ).rows[0];
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'Ответ сотрудника', $4)`, [
    orgId,
    row.ticket_id,
    agentId,
    opts.internal ?? false,
  ]);
  return { ticketId: row.ticket_id as string, number: Number(row.number) };
}

const points = { understood: 2, correct: 2, clarity: 1, tone: 2, process: 1 };

test('care проверяет ответы: итог по формуле, журнал, исправление заменяет проверку; сотрудник видит только свои', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  const low = await ticketWithReply(f.orgA.orgId, f.aUser.userId, f.l1.userId, { csat: 2 });
  const internal = await ticketWithReply(f.orgA.orgId, f.aUser.userId, f.l1.userId, { internal: true });
  const open = await ticketWithReply(f.orgA.orgId, f.aUser.userId, f.l1.userId, { status: 'in_progress' });
  // Выборка: решённое с ответом клиенту есть, внутренняя заметка и открытое обращение нет.
  const before = await getQaMetrics(care, { period: '7' });
  expect(before.coverage?.total).toBeGreaterThan(0);
  const mine = before.sample.filter((row) => row.agentId === f.l1.userId).map((row) => row.number);
  expect(mine).toContain(low.number);
  expect(mine).not.toContain(internal.number);
  expect(mine).not.toContain(open.number);

  const form = await getQaForm(care, { number: low.number, agent: f.l1.userId });
  expect(form.replies.map((reply) => reply.body)).toEqual(['Ответ сотрудника']);
  expect(form.review).toBeNull();

  await saveQaReview(care, { number: low.number, agent: f.l1.userId, ...points, critical: false, comment: 'Уточнить версию' });
  const saved = await pools.root.query(`select score, reviewer_id, comment from hdt_qa_reviews where ticket_id = $1`, [low.ticketId]);
  expect(saved.rows[0]).toMatchObject({ score: 80, reviewer_id: f.care.userId, comment: 'Уточнить версию' });
  const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'qa.reviewed' and object_id = $1`, [low.ticketId]);
  expect(audit.rows[0].diff).toMatchObject({ agentId: f.l1.userId, score: 80, critical: false, updated: false });
  expect(JSON.stringify(audit.rows[0].diff)).not.toContain('версию');

  // Повторное сохранение администратором заменяет проверку, критическая ошибка обнуляет итог.
  await saveQaReview(staffCtx(f.adminStaff), { number: low.number, agent: f.l1.userId, ...points, critical: true, comment: '' });
  const again = await pools.root.query(`select score, reviewer_id, comment from hdt_qa_reviews where ticket_id = $1`, [low.ticketId]);
  expect(again.rows).toHaveLength(1);
  expect(again.rows[0]).toMatchObject({ score: 0, reviewer_id: f.adminStaff.userId, comment: null });

  // Проверенное уходит из выборки; сотрудник видит свою проверку и только себя в сводке.
  expect((await getQaMetrics(care, { period: '7' })).sample.map((row) => row.number)).not.toContain(low.number);
  expect((await getQaMetrics(care, { period: '7' })).coverage?.checked).toBe((before.coverage?.checked ?? 0) + 1);
  const own = await getQaMetrics(staffCtx(f.l1), { period: '7' });
  expect(own.coverage).toBeNull();
  expect(own.canReview).toBe(false);
  expect(own.sample).toEqual([]);
  expect(own.agents.map((row) => row.agentId)).toEqual([f.l1.userId]);
  expect(own.reviews.find((row) => row.number === low.number)).toMatchObject({ score: 0, critical: true });
});

test('права: первая линия не проверяет, свои ответы не проверяют, открытое обращение и чужая база отклоняются', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  const done = await ticketWithReply(f.orgA.orgId, f.aUser.userId, f.l1.userId);
  const careOwn = await ticketWithReply(f.orgA.orgId, f.aUser.userId, f.care.userId);
  const open = await ticketWithReply(f.orgA.orgId, f.aUser.userId, f.l1.userId, { status: 'in_progress' });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  await expect(saveQaReview(l2, { number: done.number, agent: f.l1.userId, ...points, critical: false })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(getQaForm(staffCtx(f.l1), { number: done.number, agent: f.l1.userId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveQaReview(care, { number: careOwn.number, agent: f.care.userId, ...points, critical: false })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveQaReview(care, { number: open.number, agent: f.l1.userId, ...points, critical: false })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveQaReview(care, { number: done.number, agent: f.adminStaff.userId, ...points, critical: false })).rejects.toMatchObject({ code: 'not_found' });
  await expect(saveQaReview(care, { number: done.number, agent: f.l1.userId, ...points, understood: 3, critical: false })).rejects.toMatchObject({ code: 'invalid_input' });
  // База держит формулу итога и запрет на свои ответы.
  await expect(
    pools.root.query(`insert into hdt_qa_reviews (ticket_id, agent_id, reviewer_id, understood, correct, clarity, tone, process, score) values ($1, $2, $3, 2, 2, 2, 2, 2, 90)`, [done.ticketId, f.l1.userId, f.care.userId]),
  ).rejects.toThrow(/check constraint/);
  await expect(
    pools.root.query(`insert into hdt_qa_reviews (ticket_id, agent_id, reviewer_id, understood, correct, clarity, tone, process, score) values ($1, $2, $2, 2, 2, 2, 2, 2, 100)`, [done.ticketId, f.l1.userId]),
  ).rejects.toThrow(/check constraint/);
  // Политики: вторая линия не пишет в обход, первая линия не читает чужие проверки.
  await saveQaReview(care, { number: done.number, agent: f.l1.userId, ...points, critical: false });
  await expect(
    asActor(pools.app, l2.actor, (c) => c.query(`insert into hdt_qa_reviews (ticket_id, agent_id, reviewer_id, understood, correct, clarity, tone, process, score) values ($1, $2, $3, 2, 2, 2, 2, 2, 100)`, [careOwn.ticketId, f.care.userId, l2.actor.userId])),
  ).rejects.toThrow(/row-level security/);
  const otherL1 = await staffWithRole('agent_l1');
  expect((await asActor(pools.app, otherL1.actor, (c) => c.query(`select * from hdt_qa_reviews where ticket_id = $1`, [done.ticketId]))).rowCount).toBe(0);
  expect((await asActor(pools.app, f.l1.actor, (c) => c.query(`select * from hdt_qa_reviews where ticket_id = $1`, [done.ticketId]))).rowCount).toBe(1);
});
