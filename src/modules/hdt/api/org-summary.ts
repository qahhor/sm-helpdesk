import 'server-only';
import { and, desc, eq, gte, isNotNull, sql } from 'drizzle-orm';
import type { ClientActor, StaffActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { HdtError } from '../error';
import { z } from 'zod';
import { parseInput } from '../input';
import { TICKET_STATUSES, type TicketStatus } from '../pref';
import { tickets } from '../schema';

// Модуль hdt, слой api: сводка по обращениям организации для администратора клиента (ТЗ 5.1: client_admin видит все
// обращения организации; волна 7, T8). Числа по статусам. Организация берётся из актора, а не из запроса; запрос
// идёт под актором клиента, политика RLS отдаёт только строки его организации. Обычному участнику сводки нет.

export type OrgTicketSummary = { total: number; open: number; byStatus: Record<TicketStatus, number> };

const CLOSED: readonly TicketStatus[] = ['resolved', 'closed'];

export async function orgTicketSummary(ctx: { actor: ClientActor }): Promise<OrgTicketSummary> {
  const actor = ctx.actor;
  if (actor.type !== 'client' || actor.orgRole !== 'client_admin') throw new HdtError('forbidden');
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ status: tickets.status, count: sql<number>`count(*)::int` })
      .from(tickets)
      .where(eq(tickets.orgId, actor.orgId))
      .groupBy(tickets.status),
  );
  const byStatus = Object.fromEntries(TICKET_STATUSES.map((status) => [status, 0])) as Record<TicketStatus, number>;
  for (const row of rows) if ((TICKET_STATUSES as readonly string[]).includes(row.status)) byStatus[row.status as TicketStatus] = row.count;
  const total = Object.values(byStatus).reduce((sum, n) => sum + n, 0);
  return { total, open: total - CLOSED.reduce((sum, status) => sum + byStatus[status], 0), byStatus };
}

/** За сколько дней обращения подсказывают модули Smartup организации (план EXT1-4, KX-1, решение 0344). */
export const ORG_MODULES_HINT_DAYS = 180;

/**
 * Модули Smartup из обращений организации за ORG_MODULES_HINT_DAYS дней (решение 0344): подсказка на карточке
 * организации, какие модули ей отметить. Сотрудник читает обращения своими правами (RLS); чаще упомянутые первыми.
 */
export async function orgTicketModules(ctx: { actor: StaffActor }, orgId: string, now: Date = new Date()): Promise<{ moduleId: string; count: number }[]> {
  const actor = ctx.actor;
  if (actor?.type !== 'staff') throw new HdtError('forbidden');
  const id = parseInput(z.uuid(), orgId);
  const since = new Date(now.getTime() - ORG_MODULES_HINT_DAYS * 86_400_000);
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ moduleId: tickets.moduleId, count: sql<number>`count(*)::int` })
      .from(tickets)
      .where(and(eq(tickets.orgId, id), isNotNull(tickets.moduleId), gte(tickets.createdOn, since)))
      .groupBy(tickets.moduleId)
      .orderBy(desc(sql`count(*)`)),
  );
  return rows.flatMap((row) => (row.moduleId ? [{ moduleId: row.moduleId, count: row.count }] : []));
}
