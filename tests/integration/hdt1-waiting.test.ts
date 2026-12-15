import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import { getTicket, setPriority, setStatus, ticketsMinute } from '@/modules/hdt/api';
import { addWorkingDays, TASHKENT_DEFAULT } from '@/modules/hdt/sla';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// HDT1, Б2 (FR-TK-15, решение 0551): напоминание и автозакрытие "Ждём вашего ответа" считаются от входа в статус.
// Смена приоритета на паузе переносит sla_paused_on (решение 0320), но отсчёт ожидания клиента не трогает.

const SYSTEM = { type: 'system', job: 'tickets.minute' } as const;
const row = (ticketId: string) =>
  pools.root.query(`select status, sla_paused_on, waiting_customer_since, waiting_reminded_on from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);
const reminders = (ticketId: string) =>
  pools.root.query(`select 1 from hdn_outbox o join hdt_tickets t on t.ticket_id = $1 where o.template = 'waiting_reminder' and o.payload->>'number' = t.number::text`, [ticketId]).then((r) => r.rowCount);

test('вход в "Ждём" ставит начало ожидания, выход очищает, смена приоритета не трогает', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aMine;
  await setStatus(staffCtx(f.l1), { number: t.number, to: 'waiting_customer' });
  const entered = await row(t.ticketId);
  expect(entered.waiting_customer_since).not.toBeNull();
  await new Promise((r) => setTimeout(r, 20));
  await setPriority(staffCtx(f.l1), { number: t.number, priority: 'p1', reason: 'Стоит склад' });
  const after = await row(t.ticketId);
  expect(after.waiting_customer_since.toISOString()).toBe(entered.waiting_customer_since.toISOString());
  await setStatus(staffCtx(f.l1), { number: t.number, to: 'in_progress' });
  expect((await row(t.ticketId)).waiting_customer_since).toBeNull();
});

test('актор без прав суперпользователя не сдвигает начало ожидания', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aMine;
  await setStatus(staffCtx(f.l1), { number: t.number, to: 'waiting_customer' });
  const before = (await row(t.ticketId)).waiting_customer_since;
  // Обновление под актором (не суперпользователь): триггер возвращает прежнее значение.
  await withActor(SYSTEM, (tx) => tx.execute(sql`update hdt_tickets set waiting_customer_since = now() + interval '3 days' where ticket_id = ${t.ticketId}`));
  expect((await row(t.ticketId)).waiting_customer_since.toISOString()).toBe(before.toISOString());
});

test('смена приоритета в "Ждём" не повторяет напоминание и не сдвигает автозакрытие', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  // Пятница 20.11.2026 12:00 по Ташкенту.
  const start = new Date('2026-11-20T07:00:00Z');
  await pools.root.query(`update hdt_tickets set status = 'waiting_customer', sla_paused_on = $2, last_client_message_on = null where ticket_id = $1`, [t.ticketId, start]);
  expect((await row(t.ticketId)).waiting_customer_since.toISOString()).toBe(start.toISOString());
  const remindAt = addWorkingDays(start, 3, TASHKENT_DEFAULT);
  await ticketsMinute(SYSTEM, new Date(remindAt.getTime() + 60_000));
  expect(await reminders(t.ticketId)).toBe(1);
  // Приоритет сменили после напоминания: пауза начинается заново, ожидание клиента нет.
  await setPriority(staffCtx(f.l1), { number: t.number, priority: 'p1', reason: 'Стоит склад' });
  const shifted = await row(t.ticketId);
  expect(shifted.sla_paused_on.getTime()).toBeGreaterThan(start.getTime());
  expect(shifted.waiting_customer_since.toISOString()).toBe(start.toISOString());
  await ticketsMinute(SYSTEM, new Date(remindAt.getTime() + 120_000));
  expect(await reminders(t.ticketId)).toBe(1);
  // Автозакрытие через 7 рабочих дней от входа в статус.
  const closeAt = addWorkingDays(start, 7, TASHKENT_DEFAULT);
  await ticketsMinute(SYSTEM, new Date(closeAt.getTime() + 60_000));
  expect((await row(t.ticketId)).status).toBe('closed');
  // Итог "Клиент не ответил" (HDT1, Б7; решение 0555): не решено, оценку не просят.
  expect((await pools.root.query(`select resolution_type from hdt_tickets where ticket_id = $1`, [t.ticketId])).rows[0].resolution_type).toBe('no_response');
  expect((await getTicket(await clientCtx(f.aUser), t.number))?.can.rate).toBe(false);
});
