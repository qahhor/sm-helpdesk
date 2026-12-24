import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { SlaConfig } from '@/modules/hdr/api';
import type { Priority, Queue } from '../pref';
import { type LineSettings, pickupDueOf } from './lines';

// Модуль hdt, слой core: просрочка срока "взять в работу" (FR-LINE-06; план HDR2, 1.3, решение 0666). Срок тот же, что на
// карточке обращения: у второй линии по текущему приоритету от момента передачи, у продаж записанный при передаче.

type Line = Exclude<Queue, 'l1'>;
export type OverduePickup = { ticketId: string; orgId: string; line: Line; dueOn: Date };

/** Последняя передача обращения: более поздней нет. */
const LATEST = sql`not exists (select 1 from hdt_ticket_line_transfers y where y.ticket_id = x.ticket_id and y.created_on > x.created_on)`;

/** Невзятые передачи с прошедшим сроком, ещё не отмеченные. Отметка раньше передачи осталась от прежней передачи. */
export async function overduePickupsTx(tx: Tx, input: { config: SlaConfig; settings: LineSettings; now: Date; limit: number }): Promise<OverduePickup[]> {
  const found = await tx.execute<{ ticket_id: string; org_id: string; priority: Priority; queue: Line; created_on: Date | string; pickup_due_on: Date | string }>(sql`
    select t.ticket_id, t.org_id, t.priority, t.queue, x.created_on, x.pickup_due_on
      from hdt_ticket_line_transfers x
      join hdt_tickets t on t.ticket_id = x.ticket_id
     where x.picked_up_on is null and x.to_line <> 'l1' and x.pickup_due_on is not null and t.queue = x.to_line
       and t.status not in ('resolved', 'closed') and (t.pickup_breached_on is null or t.pickup_breached_on < x.created_on)
       and ${LATEST}
     order by x.created_on
     limit ${input.limit}`);
  return found.rows
    .map((row) => {
      let dueOn = new Date(row.pickup_due_on);
      if (row.queue !== 'sales') {
        try {
          dueOn = pickupDueOf(input, row.priority, new Date(row.created_on));
        } catch {
          // Календарь без рабочего времени: остаётся срок, записанный при передаче, как на карточке.
        }
      }
      return { ticketId: row.ticket_id, orgId: row.org_id, line: row.queue, dueOn };
    })
    .filter((row) => row.dueOn.getTime() < input.now.getTime());
}

/** Отметка ставится под блокировкой строки: взяли или передали дальше за это время, отметки нет. */
export async function markPickupBreachedTx(tx: Tx, pickup: OverduePickup): Promise<boolean> {
  const marked = await tx.execute(sql`
    update hdt_tickets t set pickup_breached_on = ${pickup.dueOn.toISOString()}::timestamptz
     where t.ticket_id = ${pickup.ticketId} and t.queue = ${pickup.line} and t.status not in ('resolved', 'closed')
       and exists (select 1 from hdt_ticket_line_transfers x where x.ticket_id = t.ticket_id and x.to_line = t.queue and x.picked_up_on is null
                     and (t.pickup_breached_on is null or t.pickup_breached_on < x.created_on) and ${LATEST})
    returning t.ticket_id`);
  return marked.rows.length > 0;
}

/**
 * Передачи периода с известным исходом по линиям: взятые и те, чей срок прошёл, а их не взяли. Невзятая передача
 * считается, пока она последняя у обращения, и только если срок прошёл раньше решения.
 */
export async function pickupCountsTx(tx: Tx, range: { from: Date; to: Date }, now: Date): Promise<{ line: Line; total: number; ok: number }[]> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const found = await tx.execute<{ line: Line; total: number; ok: number }>(sql`
    select x.to_line as line, count(*)::int as total, count(*) filter (where x.picked_up_on <= x.pickup_due_on)::int as ok
      from hdt_ticket_line_transfers x
      join hdt_tickets t on t.ticket_id = x.ticket_id
     where x.to_line <> 'l1' and x.pickup_due_on is not null
       and x.created_on >= ${range.from.toISOString()}::timestamptz and x.created_on < ${range.to.toISOString()}::timestamptz
       and (x.picked_up_on is not null or (x.pickup_due_on < least(coalesce(t.resolved_on, t.closed_on, ${at}), ${at}) and ${LATEST}))
     group by x.to_line
     order by array_position(array['l2', 'care', 'sales'], x.to_line)`);
  return found.rows;
}
