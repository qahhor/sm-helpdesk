import { expect, test } from 'vitest';
import { reopenTicket, setStatus, takeTicket } from '@/modules/hdt/api';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// План HDT1, пункт Б1 (FR-AG-09): открытое заново обращение не несёт итог прежнего закрытия. Иначе после повторного
// открытия и автозакрытия из "Ждём вашего ответа" обращение считалось решённым со старым временем, а итог "Вопрос снят
// клиентом" прятал оценку. Очистку делает база при выходе из "Решено" или "Закрыто" любым путём.

const outcome = (ticketId: string) =>
  pools.root
    .query(`select status, resolution_type, resolved_version, resolved_on, closed_on, first_response_due_on, resolution_due_on from hdt_tickets where ticket_id = $1`, [ticketId])
    .then((r) => r.rows[0]);

const CLEARED = { resolution_type: null, resolved_version: null, resolved_on: null, closed_on: null };

test('сотрудник открывает решённое заново: итог, версия и даты закрытия очищены, сроки прежние', async () => {
  const f = await seedTwoOrgs();
  const l2 = staffCtx(f.care);
  const t = f.tickets.aOrg;
  await takeTicket(l2, t.number);
  await setStatus(l2, { number: t.number, to: 'resolved', resolution: 'fixed_in_version', version: '5.12' });
  const resolved = await outcome(t.ticketId);
  expect(resolved).toMatchObject({ status: 'resolved', resolution_type: 'fixed_in_version', resolved_version: '5.12' });
  expect(resolved.resolved_on).not.toBeNull();
  await setStatus(l2, { number: t.number, to: 'in_progress' });
  const reopened = await outcome(t.ticketId);
  expect(reopened).toMatchObject({ status: 'in_progress', ...CLEARED });
  expect(reopened.resolution_due_on).not.toBeNull();
  // Новое решение ставит новый итог и время.
  await setStatus(l2, { number: t.number, to: 'resolved', resolution: 'solved' });
  expect((await outcome(t.ticketId)).resolution_type).toBe('solved');
});

test('клиент открывает закрытое с итогом "снят клиентом": итог и время закрытия очищены', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  await pools.root.query(
    `update hdt_tickets set status = 'closed', resolution_type = 'withdrawn', resolved_on = now(), closed_on = now(), sla_paused_on = now() where ticket_id = $1`,
    [t.ticketId],
  );
  await reopenTicket(await clientCtx(f.aUser), { number: t.number, body: 'Снова не работает' });
  expect(await outcome(t.ticketId)).toMatchObject({ status: 'in_progress', ...CLEARED });
});

test('любой путь выхода из "Решено" очищает итог; переход между "Решено" и "Закрыто" итог сохраняет', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set status = 'resolved', resolution_type = 'solved', resolved_on = now(), sla_paused_on = now() where ticket_id = $1`, [t.ticketId]);
  await pools.root.query(`update hdt_tickets set status = 'closed', closed_on = now() where ticket_id = $1`, [t.ticketId]);
  const closed = await outcome(t.ticketId);
  expect(closed).toMatchObject({ status: 'closed', resolution_type: 'solved' });
  expect(closed.resolved_on).not.toBeNull();
  await pools.root.query(`update hdt_tickets set status = 'in_progress' where ticket_id = $1`, [t.ticketId]);
  expect(await outcome(t.ticketId)).toMatchObject({ status: 'in_progress', ...CLEARED });
});
