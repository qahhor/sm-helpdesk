import { expect, test, vi } from 'vitest';
import type { StaffContext } from '@/modules/hdu/api';
import { saveTicketFieldAction } from '@/app/[locale]/(agent)/agent/tickets/[number]/field-actions';
import { setPriority } from '@/modules/hdt/api';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Поля обращения без кнопки "Применить" (шаг U1-3, решение 0300): одно действие сохранения поля поверх тех же
// действий модуля обращений. Права, версия страницы, событие и аудит в той же транзакции остаются за модулем.

const session = vi.hoisted(() => ({ current: null as StaffContext | null }));
vi.mock('@/modules/hdu/api', async (original) => ({
  ...(await original<typeof import('@/modules/hdu/api')>()),
  requireStaffActor: async () => {
    if (!session.current) throw new Error('нет сессии в тесте');
    return session.current;
  },
}));

const row = (ticketId: string) =>
  pools.root.query(`select assignee_id, type, module_id, priority, priority_confirmed from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);
const audit = (ticketId: string) =>
  pools.root.query(`select action from hdc_audit_log where object_id = $1 order by created_on, audit_id`, [ticketId]).then((r) => r.rows.map((x) => x.action as string));

test('исполнитель, тип, модуль и приоритет сохраняются по одному полю с событием и аудитом', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  session.current = staffCtx(f.l1);
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('u1-3-fields', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  const seen = new Date().toISOString();

  expect(await saveTicketFieldAction({ field: 'assignee', number: t.number, seen, value: f.care.userId })).toEqual({ ok: true });
  expect(await saveTicketFieldAction({ field: 'type', number: t.number, seen, value: 'question' })).toEqual({ ok: true });
  expect(await saveTicketFieldAction({ field: 'module', number: t.number, seen, value: moduleId })).toEqual({ ok: true });
  // Смена приоритета без причины отклоняется кодом, значение не меняется (FR-SLA-03, решение 0284).
  expect(await saveTicketFieldAction({ field: 'priority', number: t.number, seen, value: 'p1', reason: ' ' })).toEqual({ ok: false, code: 'reason_required' });
  expect((await row(t.ticketId)).priority).toBe('p2');
  expect(await saveTicketFieldAction({ field: 'priority', number: t.number, seen, value: 'p1', reason: 'Стоит склад' })).toEqual({ ok: true });

  expect(await row(t.ticketId)).toMatchObject({ assignee_id: f.care.userId, type: 'question', module_id: moduleId, priority: 'p1', priority_confirmed: true });
  expect(await audit(t.ticketId)).toEqual(expect.arrayContaining(['ticket.assigned', 'ticket.type_changed', 'ticket.module_changed', 'ticket.priority_changed']));
  // Пустое значение снимает исполнителя и модуль.
  expect(await saveTicketFieldAction({ field: 'assignee', number: t.number, value: '' })).toEqual({ ok: true });
  expect(await saveTicketFieldAction({ field: 'module', number: t.number, value: '' })).toEqual({ ok: true });
  expect(await row(t.ticketId)).toMatchObject({ assignee_id: null, module_id: null });
});

test('со старой страницы поле не затирает изменение коллеги; product получает отказ; чужое обращение не найдено', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  const stale = new Date(Date.now() - 60_000).toISOString();
  await setPriority(staffCtx(f.care), { number: t.number, priority: 'p1', reason: 'Стоит склад' });

  session.current = staffCtx(f.l1);
  expect(await saveTicketFieldAction({ field: 'type', number: t.number, seen: stale, value: 'question' })).toEqual({ ok: false, code: 'changed' });
  expect((await row(t.ticketId)).type).toBe('bug');

  session.current = staffCtx(await staffWithRole('product'));
  expect(await saveTicketFieldAction({ field: 'type', number: t.number, value: 'question' })).toEqual({ ok: false, code: 'forbidden' });
  expect(await saveTicketFieldAction({ field: 'assignee', number: t.number, value: f.l1.userId })).toEqual({ ok: false, code: 'forbidden' });
  expect(await row(t.ticketId)).toMatchObject({ type: 'bug', assignee_id: null });

  session.current = staffCtx(f.l1);
  expect(await saveTicketFieldAction({ field: 'type', number: 999_999, value: 'question' })).toEqual({ ok: false, code: 'not_found' });
});
