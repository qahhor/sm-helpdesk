import { expect, test } from 'vitest';
import { getAgentTicket, postStaffMessage, setStatus, ticketsMinute } from '@/modules/hdt/api';
import { addWorkingDays, TASHKENT_DEFAULT } from '@/modules/hdt/sla';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// HDT2, Б20 (часть Ж, вопрос 2): новый вопрос с отметкой "Ждём ответа клиента", когда обращение уже ждёт, начинает
// отсчёт напоминания и автозакрытия заново. Ответ без отметки и заметка отсчёт не трогают.

const SYSTEM = { type: 'system', job: 'tickets.minute' } as const;
const START = new Date('2026-11-20T07:00:00Z');
const row = (ticketId: string) =>
  pools.root.query(`select status, waiting_customer_since, waiting_reminded_on from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);

async function waiting() {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set status = 'waiting_customer', sla_paused_on = $2, last_client_message_on = null where ticket_id = $1`, [t.ticketId, START]);
  expect((await row(t.ticketId)).waiting_customer_since.toISOString()).toBe(START.toISOString());
  const post = async (body: string, opts: Record<string, unknown>) =>
    postStaffMessage(staffCtx(f.l1), { number: t.number, body, seenVersion: (await getAgentTicket(staffCtx(f.l1), t.number))?.version ?? '', internal: false, ...opts });
  return { f, t, post };
}

test('новый вопрос с отметкой "Ждём ответа клиента" начинает отсчёт заново: прежний срок обращение не закрывает', async () => {
  const { t, post } = await waiting();
  // Напоминание прежнего периода уже ушло.
  await pools.root.query(`update hdt_tickets set waiting_reminded_on = $2 where ticket_id = $1`, [t.ticketId, addWorkingDays(START, 3, TASHKENT_DEFAULT)]);
  const before = Date.now();
  await post('Пришлите ещё снимок экрана', { waitForClient: true });
  const after = await row(t.ticketId);
  expect(after.status).toBe('waiting_customer');
  expect(after.waiting_customer_since.getTime()).toBeGreaterThanOrEqual(before - 5_000);
  // По прежнему отсчёту обращение закрылось бы.
  await ticketsMinute(SYSTEM, new Date(addWorkingDays(START, 7, TASHKENT_DEFAULT).getTime() + 60_000));
  expect((await row(t.ticketId)).status).toBe('waiting_customer');
  // По новому: сначала напоминание, затем закрытие.
  const since = after.waiting_customer_since as Date;
  await ticketsMinute(SYSTEM, new Date(addWorkingDays(since, 3, TASHKENT_DEFAULT).getTime() + 60_000));
  expect((await row(t.ticketId)).waiting_reminded_on.getTime()).toBeGreaterThan(since.getTime());
  await ticketsMinute(SYSTEM, new Date(addWorkingDays(since, 7, TASHKENT_DEFAULT).getTime() + 60_000));
  expect((await row(t.ticketId)).status).toBe('closed');
});

test('ответ без отметки и внутренняя заметка отсчёт не трогают', async () => {
  const { t, post } = await waiting();
  await post('Передали коллегам', { waitForClient: false });
  await post('Ждём клиента', { internal: true });
  expect((await row(t.ticketId)).waiting_customer_since.toISOString()).toBe(START.toISOString());
});

test('первый вопрос ставит начало ожидания при входе в статус', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aMine;
  await setStatus(staffCtx(f.l1), { number: t.number, to: 'waiting_customer' });
  expect((await row(t.ticketId)).waiting_customer_since).not.toBeNull();
});
