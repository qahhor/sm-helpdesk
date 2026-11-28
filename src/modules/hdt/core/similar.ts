import 'server-only';
import { and, desc, eq, isNull, ne, notInArray } from 'drizzle-orm';
import { type StaffActor, withActor } from '@/db/with-actor';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { tickets } from '../schema';
import { rankSimilar } from '../similar';

// Модуль hdt, слой core: похожие обращения для страницы обращения сотрудника (волна 9, задача 2; FR-AG-05; решение 5
// плана W9). Запрос идёт под актором сотрудника: что ему не видно по политике hdt_tickets_internal_select, в блок не
// попадёт и при будущем сужении прав. Само обращение, слитые дубли и обращения служебной организации "Неопознанные"
// не показываются.

/** Строк в блоке. */
export const SIMILAR_SHOWN = 5;
/** Новых обращений модуля, среди которых ищутся общие слова темы (как у инструмента MCP). */
const MODULE_POOL = 200;

export type SimilarRow = { ticketId: string; number: number; title: string; status: string; orgId: string; createdOn: Date; errorSignature: string | null };

const columns = {
  ticketId: tickets.ticketId,
  number: tickets.number,
  title: tickets.title,
  status: tickets.status,
  orgId: tickets.orgId,
  createdOn: tickets.createdOn,
  errorSignature: tickets.errorSignature,
};

/** Похожие на обращение: сначала та же сигнатура, затем тот же модуль с общими словами темы. Обращения не видно: null. */
export async function similarTicketsTx(actor: StaffActor, ticketId: string): Promise<{ base: SimilarRow; rows: SimilarRow[] } | null> {
  return withActor(actor, async (tx) => {
    const [base] = await tx
      .select({ ...columns, moduleId: tickets.moduleId })
      .from(tickets)
      .where(eq(tickets.ticketId, ticketId))
      .limit(1);
    if (!base) return null;
    const others = and(ne(tickets.ticketId, base.ticketId), isNull(tickets.mergedIntoId), ne(tickets.orgId, SERVICE_ORG_ID));
    const bySignature = base.errorSignature
      ? await tx
          .select(columns)
          .from(tickets)
          .where(and(others, eq(tickets.errorSignature, base.errorSignature)))
          .orderBy(desc(tickets.createdOn), desc(tickets.ticketId))
          .limit(SIMILAR_SHOWN)
      : [];
    const byModule =
      bySignature.length < SIMILAR_SHOWN && base.moduleId
        ? await tx
            .select(columns)
            .from(tickets)
            .where(and(others, eq(tickets.moduleId, base.moduleId), bySignature.length ? notInArray(tickets.ticketId, bySignature.map((row) => row.ticketId)) : undefined))
            .orderBy(desc(tickets.createdOn), desc(tickets.ticketId))
            .limit(MODULE_POOL)
        : [];
    const rows = rankSimilar({ baseTitle: base.title, bySignature, byModule, title: (row) => row.title, max: SIMILAR_SHOWN });
    return { base, rows };
  });
}
