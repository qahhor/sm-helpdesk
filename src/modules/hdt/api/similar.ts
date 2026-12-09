import 'server-only';
import * as z from 'zod';
import { orgSummaries, type StaffContext } from '@/modules/hdu/api';
import { HUMAN_STAFF_ROLES } from '@/modules/hdu/pref';
import { type SimilarRow, similarToBase, similarTicketsTx } from '../core/similar';
import { HdtError } from '../error';
import type { TicketStatus } from '../pref';
import { isTicketFacts, type TicketFacts } from './ticket-facts';

// Модуль hdt, слой api: блок "Похожие обращения" на странице обращения сотрудника (волна 9, задача 2; FR-AG-05,
// образец 8.4; решения 5-7 плана W9). Только сотрудник-человек: актор клиента, AI-сотрудника и системы получает
// forbidden. Строка без описания и переписки: номер, тема, статус, организация, дата и две отметки.
// Подсчёт слов общий с инструментом MCP similar_tickets (решение 6): он берёт функцию отсюда.

export { rankSimilar, titleWords } from '../similar';

export type SimilarTicket = {
  number: number;
  title: string;
  status: TicketStatus;
  createdOn: Date;
  orgName: string | null;
  /** Та же сигнатура ошибки, что у обращения страницы. */
  signatureMatch: boolean;
  /** Та же организация, что у обращения страницы. */
  sameOrg: boolean;
};

const input = z.strictObject({ ticketId: z.uuid() });

function requireHuman(ctx: StaffContext): void {
  const actor = ctx?.actor;
  if (actor?.type !== 'staff' || !(HUMAN_STAFF_ROLES as readonly string[]).includes(actor.staffRole)) throw new HdtError('forbidden');
}

export async function similarTickets(ctx: StaffContext, raw: unknown): Promise<SimilarTicket[]> {
  requireHuman(ctx);
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new HdtError('invalid_input');
  const found = await similarTicketsTx(ctx.actor, parsed.data.ticketId);
  return found ? viewOf(ctx, found.base, found.rows) : [];
}

/**
 * То же по сведениям, которые страница уже прочитала (getAgentTicket под тем же актором; аудит удобства 06.12.2026,
 * П3; решение 0319): само обращение не перечитывается, похожие читаются под актором сотрудника и политикой RLS, как
 * раньше. Право то же: только сотрудник-человек.
 */
export async function similarTicketsFor(ctx: StaffContext, facts: TicketFacts): Promise<SimilarTicket[]> {
  requireHuman(ctx);
  if (!isTicketFacts(facts)) throw new HdtError('invalid_input');
  const base = { ticketId: facts.ticketId, number: facts.number, title: facts.title, status: facts.status, orgId: facts.orgId, createdOn: facts.createdOn, errorSignature: facts.errorSignature, moduleId: facts.moduleId };
  return viewOf(ctx, base, await similarToBase(ctx.actor, base));
}

async function viewOf(ctx: StaffContext, base: SimilarRow, rows: SimilarRow[]): Promise<SimilarTicket[]> {
  if (rows.length === 0) return [];
  const orgs = await orgSummaries(ctx, rows.map((row) => row.orgId));
  return rows.map((row) => ({
    number: row.number,
    title: row.title,
    status: row.status as TicketStatus,
    createdOn: row.createdOn,
    orgName: orgs.get(row.orgId)?.name ?? null,
    signatureMatch: base.errorSignature !== null && row.errorSignature === base.errorSignature,
    sameOrg: row.orgId === base.orgId,
  }));
}
