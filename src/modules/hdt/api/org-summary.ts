import 'server-only';
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { ClientActor, StaffActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { HdtError } from '../error';
import { z } from 'zod';
import { parseInput } from '../input';
import { OPEN_STATUSES, SETTLED_STATUSES, TICKET_STATUSES, type TicketStatus } from '../pref';
import { tickets } from '../schema';
import { canSeeBreakdown } from './metrics';

// Модуль hdt, слой api: сводка по обращениям организации для администратора клиента (ТЗ 5.1: client_admin видит все
// обращения организации; волна 7, T8). Числа по статусам. Организация берётся из актора, а не из запроса; запрос
// идёт под актором клиента, политика RLS отдаёт только строки его организации. Обычному участнику сводки нет.

export type OrgTicketSummary = { total: number; open: number; byStatus: Record<TicketStatus, number> };

const CLOSED = SETTLED_STATUSES;
/** Не решённые и не закрытые: перечнем, чтобы индекс (org_id, status) брал только их. */
const OPEN = OPEN_STATUSES;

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

/** За сколько дней блок "Клиент" страницы обращения считает новые обращения и оценку (холст, метка М8). */
export const ORG_PULSE_DAYS = 30;

export type OrgTicketPulse = { open: number; recent: number; csatAverage: number | null; rated: number };

/**
 * Счётчики организации для блока "Клиент" на странице обращения (сверка с холстом 14.12, решение 0389 п. 26): открытые
 * обращения, созданные за ORG_PULSE_DAYS дней и средняя оценка за тот же срок. Объединённые в другое не считаются.
 * Сотрудник читает обращения своими правами (RLS). Оценку видят только те, кому открыт срез по организациям (решение
 * 0426, как карточка организации): остальным csatAverage = null.
 */
export async function orgTicketPulse(ctx: StaffContext, orgId: string, now: Date = new Date()): Promise<OrgTicketPulse> {
  const actor = ctx?.actor;
  if (actor?.type !== 'staff') throw new HdtError('forbidden');
  const id = parseInput(z.uuid(), orgId);
  const since = new Date(now.getTime() - ORG_PULSE_DAYS * 86_400_000);
  const recent = gte(tickets.createdOn, since);
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({
        open: sql<number>`count(*) filter (where ${inArray(tickets.status, OPEN)})::int`,
        recent: sql<number>`count(*) filter (where ${recent})::int`,
        csatAverage: sql<number | null>`avg(${tickets.csatScore}) filter (where ${recent})::float8`,
        rated: sql<number>`count(${tickets.csatScore}) filter (where ${recent})::int`,
      })
      .from(tickets)
      // Отбор только открытых и недавних (HDT2, М17): индексы (org_id, status) и (org_id, created_on) читают их, а не
      // всю историю организации на каждом показе обращения.
      .where(and(eq(tickets.orgId, id), isNull(tickets.mergedIntoId), or(inArray(tickets.status, OPEN), recent))),
  );
  const seeRating = canSeeBreakdown(ctx);
  return {
    open: row?.open ?? 0,
    recent: row?.recent ?? 0,
    csatAverage: seeRating && row?.csatAverage != null ? Math.round(row.csatAverage * 10) / 10 : null,
    rated: seeRating ? (row?.rated ?? 0) : 0,
  };
}
