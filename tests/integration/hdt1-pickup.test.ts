import { expect, test } from 'vitest';
import { getAgentTicket, setPriority, transferToL2 } from '@/modules/hdt/api';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// HDT1, Б5 и Б6 (FR-LINE-06, ТЗ стр. 3260; решение 0552): срок "взять в работу" идёт по текущему приоритету, а
// строку передачи правилом пишет только система, без автора.

const NOTE = { reason: 'suspected_bug', checked: 'Проверено по памятке', needed: 'Посмотреть журнал сервера', checklist: [] };

test('подъём приоритета до P1 после передачи сокращает срок "взять в работу"', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set priority = 'p4' where ticket_id = $1`, [t.ticketId]);
  await transferToL2(staffCtx(f.l1), { number: t.number, ...NOTE });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const before = (await getAgentTicket(l2, t.number))?.pickup?.dueOn;
  expect(before).toBeTruthy();
  await setPriority(l2, { number: t.number, priority: 'p1', reason: 'Стоит склад' });
  const after = (await getAgentTicket(l2, t.number))?.pickup?.dueOn;
  expect(after).toBeTruthy();
  expect(new Date(after!).getTime()).toBeLessThan(new Date(before!).getTime());
});

test('строку передачи правилом пишет только система; сотрудник такую строку не пишет', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  const insert = `insert into hdt_ticket_line_transfers (ticket_id, from_line, to_line, reason_code, by_user, pickup_due_on) values ($1, 'l1', 'l2', 'rule', $2, now())`;
  // Сотрудник: ни без автора, ни от своего имени с причиной "rule".
  await expect(asActor(pools.app, f.l1.actor, (c) => c.query(insert, [t.ticketId, null]))).rejects.toThrow();
  await expect(asActor(pools.app, f.l1.actor, (c) => c.query(insert, [t.ticketId, f.l1.userId]))).rejects.toThrow();
  // Система: только без автора и с причиной "rule".
  const system = { type: 'system', job: 'automation.process' } as const;
  await expect(asActor(pools.app, system, (c) => c.query(insert, [t.ticketId, f.l1.userId]))).rejects.toThrow();
  await expect(
    asActor(pools.app, system, (c) =>
      c.query(`insert into hdt_ticket_line_transfers (ticket_id, from_line, to_line, reason_code, checked, needed, by_user, pickup_due_on) values ($1, 'l1', 'l2', 'other', 'а', 'б', null, now())`, [t.ticketId]),
    ),
  ).rejects.toThrow();
  await asActor(pools.app, system, (c) => c.query(insert, [t.ticketId, null]));
  expect((await pools.root.query(`select reason_code, by_user from hdt_ticket_line_transfers where ticket_id = $1`, [t.ticketId])).rows).toEqual([{ reason_code: 'rule', by_user: null }]);
});
