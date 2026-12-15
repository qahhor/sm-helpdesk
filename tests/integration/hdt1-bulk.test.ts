import { afterEach, expect, test } from 'vitest';
import { bulkAction, createTicket } from '@/modules/hdt/api';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// План HDT1, пункт Б11 (FR-AG-20 "итог по каждому"): сбой базы на одном обращении (не отказ модуля) не обрывает
// массовое действие. Обращение попадает в отказ с кодом retry, остальные выполняются, итог перечисляет все.

const newTicket = async (member: { userId: string }, description: string) => {
  const { number } = await createTicket(await clientCtx(member), { description, type: 'bug', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  return { number, ticketId };
};

// Триггер только на одно обращение этого теста: другие файлы его не задевают.
const TRIGGER = 'hdt1_bulk_fail';
afterEach(async () => {
  await pools.root.query(`drop trigger if exists ${TRIGGER} on hdt_tickets`);
  await pools.root.query(`drop function if exists app.${TRIGGER}()`);
});

test('сбой базы на одном обращении: отказ retry, остальные назначены', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  const t1 = await newTicket(f.aUser, 'Первое');
  const t2 = await newTicket(f.aUser, 'Второе, на нём сбой');
  const t3 = await newTicket(f.aUser, 'Третье');
  await pools.root.query(
    `create function app.${TRIGGER}() returns trigger language plpgsql as $$
     begin
       if new.ticket_id = '${t2.ticketId}' then raise exception 'hdt1: сбой для теста'; end if;
       return new;
     end $$`,
  );
  await pools.root.query(`create trigger ${TRIGGER} before update on hdt_tickets for each row execute function app.${TRIGGER}()`);
  const result = await bulkAction(l1, { action: 'assign', numbers: [t1.number, t2.number, t3.number], assigneeId: f.l1.userId });
  expect(result).toEqual({ done: [t1.number, t3.number], refused: [{ number: t2.number, code: 'retry' }] });
  const assignees = await pools.root.query(`select number, assignee_id from hdt_tickets where number = any($1) order by number`, [[t1.number, t2.number, t3.number]]);
  expect(assignees.rows.map((r) => r.assignee_id)).toEqual([f.l1.userId, null, f.l1.userId]);
});
