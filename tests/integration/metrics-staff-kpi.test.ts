import { expect, test } from 'vitest';
import { getStaffKpi } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdc/api';
import { staffCtx, staffWithRole } from './helpers/auth';
import { rootWithoutTriggers } from './helpers/agent';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Показатели сотрудников (план INT1, шаг INT1-1, решение 0431). Обращения периода по дате создания и текущему
// исполнителю, как срез нарушений (решение 0317). Первый ответ засчитывается автору первого публичного ответа
// сотрудника, ответы и заметки считаются по дате сообщения. Сотрудник видит себя, руководитель линии свою линию,
// Customer Care и администратор всех, продукт ничего.

const NOW = new Date('2026-10-20T10:00:00Z');
const WEEK = { period: 'custom', from: '2026-10-05', to: '2026-10-11' };
// Вторник 06.10.2026, 10:00 по Ташкенту.
const CREATED = '2026-10-06T05:00:00Z';
const RESPONDED = '2026-10-06T06:00:00Z';

type Seed = { assignee: string; responder: string; csat?: number; reopened?: boolean; notes?: number; auto?: boolean };

async function seed(orgId: string, authorId: string, rows: Seed[]): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    for (const [index, r] of rows.entries()) {
      const ticket = await client.query(
        `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, queue, assignee_id,
                                  created_on, modified_on, first_responded_on, first_response_due_on, resolution_due_on, resolved_on, closed_on, resolution_type, csat_score)
         values ($1, $2, 'question', 'minor', 'p3', 'org', $3, 'Текст', 'ru', 'portal', 'closed', 'l1', $4, $5, $5, $6,
                 '2026-10-06T07:00:00Z', '2026-10-08T05:00:00Z', '2026-10-07T05:00:00Z', '2026-10-07T05:00:00Z', 'solved', $7)
         returning ticket_id`,
        [orgId, authorId, `KPI-${index}`, r.assignee, CREATED, RESPONDED, r.csat ?? null],
      );
      const ticketId = ticket.rows[0].ticket_id as string;
      const message = (author: string, at: string, internal: boolean) =>
        client.query(
          `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, created_on, modified_on)
           values ($1, $2, $3, 'staff', 'Ответ', $4, $5, $5)`,
          [orgId, ticketId, author, internal, at],
        );
      // Автоответ правила раньше человека (автор система): первым ответом сотрудника не считается.
      if (r.auto)
        await client.query(
          `insert into hdt_ticket_messages (org_id, ticket_id, author_type, body, is_auto, created_on, modified_on)
           values ($1, $2, 'system', 'Автоответ', true, '2026-10-06T05:10:00Z', '2026-10-06T05:10:00Z')`,
          [orgId, ticketId],
        );
      await client.query("update hdt_tickets set ai_state='handed_off', ai_handoff_reason='customer_request', ai_handoff_on='2026-10-06T05:30:00Z' where ticket_id=$1", [ticketId]);
      await message(r.responder, RESPONDED, false);
      for (let n = 0; n < (r.notes ?? 0); n += 1) await message(r.assignee, '2026-10-06T08:00:00Z', true);
      if (r.reopened)
        await client.query(
          `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, actor_id, payload, created_on, modified_on)
           values ($1, $2, 'status', 'client', $3, '{"from": "resolved", "to": "in_progress"}', '2026-10-06T09:00:00Z', '2026-10-06T09:00:00Z')`,
          [orgId, ticketId, authorId],
        );
    }
    // Ответ вне периода не считается.
    await client.query(
      `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, created_on, modified_on)
       select org_id, ticket_id, $2, 'staff', 'Позже', false, '2026-10-15T05:00:00Z', '2026-10-15T05:00:00Z' from hdt_tickets where org_id = $1 and title = 'KPI-0' limit 1`,
      [orgId, rows[0]?.assignee],
    );
  } finally {
    await client.query(`set session_replication_role = origin`).catch(() => undefined);
    client.release();
  }
}

test('MET1: если Тез уже дал первый ответ, реакция человека отсчитывается от передачи, заметка её не завершает', async () => {
  const f = await seedTwoOrgs();
  await seed(f.orgA.orgId, f.aUser.userId, Array.from({ length: 5 }, () => ({
    assignee: f.care.userId, responder: f.l1.userId, auto: true,
  })));
  await rootWithoutTriggers(`update hdt_tickets set first_responded_on = '2026-10-06T05:46:00Z',
    ai_handoff_on = '2026-10-06T05:46:00Z' where title like 'KPI-%'`);
  await rootWithoutTriggers(`insert into hdt_ticket_messages
    (org_id, ticket_id, author_id, author_type, body, is_internal, created_on, modified_on)
    select org_id, ticket_id, $1, 'staff', 'Заметка', true, '2026-10-06T05:47:00Z', '2026-10-06T05:47:00Z'
    from hdt_tickets where title like 'KPI-%'`, [f.care.userId]);
  const kpi = await getStaffKpi(staffCtx(f.l1), WEEK, NOW);
  expect(kpi.items[0]?.handoff).toEqual({ count: 5, medianMinutes: 14 });
});

const lead = (ctx: StaffContext): StaffContext => ({ ...ctx, isLead: true });

test('показатели сотрудника: решено, первый ответ, сроки, оценки, открытые заново, ответы и заметки', async () => {
  const f = await seedTwoOrgs();
  const aziz = f.l1.userId;
  const kamila = f.care.userId;
  await seed(f.orgA.orgId, f.aUser.userId, [
    { assignee: aziz, responder: aziz, csat: 5, notes: 1, auto: true },
    { assignee: aziz, responder: aziz, csat: 5, notes: 1 },
    { assignee: aziz, responder: aziz, csat: 4 },
    { assignee: aziz, responder: aziz, csat: 3, reopened: true },
    { assignee: aziz, responder: aziz, csat: 5 },
    // Ответила Камила, исполнитель Азиз: первый ответ засчитан Камиле.
    { assignee: aziz, responder: kamila },
  ]);
  const view = await getStaffKpi(staffCtx(f.care), WEEK, NOW);
  expect(view.scope).toBe('all');
  const row = view.items.find((item) => item.userId === aziz);
  expect(view.items.find((item) => item.userId === kamila)?.handoff).toEqual({ count: 1, medianMinutes: null });
  expect(row?.handoff).toEqual({ count: 5, medianMinutes: 30 });
  expect(row).toMatchObject({
    name: f.l1.name,
    role: 'agent_l1',
    assigned: 6,
    resolved: 6,
    firstResponse: { count: 5, medianMinutes: 60 },
    firstResponseSla: { total: 6, percent: 100 },
    csat: { count: 5, average: 4.4, highPercent: 80 },
    reopened: { count: 1, percent: 16.7 },
    replies: 5,
    notes: 2,
  });
  const care = view.items.find((item) => item.userId === kamila);
  // Один первый ответ: меньше порога, медиана скрыта; обращений на ней нет.
  expect(care).toMatchObject({ assigned: 0, firstResponse: { count: 1, medianMinutes: null }, replies: 1, notes: 0 });
  // Строки "без исполнителя" в показателях сотрудников нет.
  expect(view.items.every((item) => typeof item.userId === 'string')).toBe(true);
});

test('кто что видит: сотрудник себя, руководитель свою линию, Customer Care и администратор всех, продукт ничего', async () => {
  const f = await seedTwoOrgs();
  const other = await staffWithRole('agent_l1');
  const second = await staffWithRole('agent_l2');
  await seed(f.orgA.orgId, f.aUser.userId, [{ assignee: other.userId, responder: other.userId }]);

  const own = await getStaffKpi(staffCtx(f.l1), WEEK, NOW);
  expect(own.scope).toBe('self');
  expect(own.items.map((item) => item.userId)).toEqual([f.l1.userId]);

  const line = await getStaffKpi(lead(staffCtx(f.l1)), WEEK, NOW);
  expect(line.scope).toBe('line');
  const ids = line.items.map((item) => item.userId);
  expect(ids).toContain(f.l1.userId);
  expect(ids).toContain(other.userId);
  expect(ids).not.toContain(f.care.userId);
  expect(ids).not.toContain(second.userId);
  expect(line.items.every((item) => item.role === 'agent_l1')).toBe(true);

  const all = await getStaffKpi(staffCtx(f.adminStaff), WEEK, NOW);
  expect(all.items.map((item) => item.userId)).toEqual(expect.arrayContaining([f.l1.userId, other.userId, second.userId, f.care.userId]));

  await expect(getStaffKpi(staffCtx(await staffWithRole('product')), WEEK, NOW)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(getStaffKpi(staffCtx(f.care), { period: 'custom', from: '2026-10-11', to: '2026-10-05' }, NOW)).rejects.toMatchObject({ code: 'invalid_input' });
});
