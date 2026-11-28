import 'server-only';
import * as z from 'zod';
import { orgSummaries, type StaffContext } from '@/modules/hdu/api';
import { HUMAN_STAFF_ROLES } from '@/modules/hdu/pref';
import { similarTicketsTx } from '../core/similar';
import { HdtError } from '../error';
import type { TicketStatus } from '../pref';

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

export async function similarTickets(ctx: StaffContext, raw: unknown): Promise<SimilarTicket[]> {
  const actor = ctx.actor;
  if (actor?.type !== 'staff' || !(HUMAN_STAFF_ROLES as readonly string[]).includes(actor.staffRole)) throw new HdtError('forbidden');
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new HdtError('invalid_input');
  const found = await similarTicketsTx(actor, parsed.data.ticketId);
  if (!found || found.rows.length === 0) return [];
  const orgs = await orgSummaries(ctx, found.rows.map((row) => row.orgId));
  return found.rows.map((row) => ({
    number: row.number,
    title: row.title,
    status: row.status as TicketStatus,
    createdOn: row.createdOn,
    orgName: orgs.get(row.orgId)?.name ?? null,
    signatureMatch: found.base.errorSignature !== null && row.errorSignature === found.base.errorSignature,
    sameOrg: row.orgId === found.base.orgId,
  }));
}
