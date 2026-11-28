import 'server-only';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { type AgentActor, withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { METRICS_MAX_DAYS } from '../metrics-util';
import { ticketMessages } from '../schema';

// Модуль hdt, слой api: запись AI-сотрудника в обращение (веха M8b, задача 6; FR-AGT-04, 05, 07; план M8b, решение 19).
// Внутренняя заметка или черновик записки второй линии строкой сообщения с author_type = agent от учётной записи
// agent_bot. Больше ничего: ни статуса, ни сроков SLA, ни "клиент ждёт с", ни исполнителя, ни уведомлений, ни событий
// правил. Это делает код сотрудника, а здесь его нет. Политика hdt_ticket_messages_agent_insert пускает строку только
// в обращение, видное агенту; триггер базы считает заметки токена запуска.

export type AgentNoteKind = 'note' | 'handoff_memo' | 'code_analysis';

/** Запись агента в транзакции его инструмента. Без returning: читать сообщения актору agent не дано. */
export async function addAgentNoteTx(tx: Tx, actor: AgentActor, input: { ticketId: string; orgId: string; kind: AgentNoteKind; body: string; messageId?: string }): Promise<void> {
  await tx.insert(ticketMessages).values({
    ...(input.messageId ? { messageId: input.messageId } : {}),
    orgId: input.orgId,
    ticketId: input.ticketId,
    authorId: actor.userId,
    authorType: 'agent',
    body: input.body,
    isInternal: true,
    source: 'staff',
    agentNoteKind: input.kind,
  });
}

// Период страницы показателей с запасом в сутки на сдвиг часового пояса.
const rangeInput = z
  .strictObject({ from: z.date(), to: z.date() })
  .refine((r) => r.from < r.to && r.to.getTime() - r.from.getTime() <= (METRICS_MAX_DAYS + 1) * 86_400_000);

export type AgentNoteCounts = Record<AgentNoteKind, number>;

/**
 * Записи AI-сотрудника в обращения за период по видам (волна 9, задача 3; FR-MET-11): заметки, записки второй линии,
 * анализы по коду. Видят все сотрудники, только числа; сообщения читаются под актором сотрудника (политика
 * hdt_ticket_messages_internal_select). Анализы по коду первая линия и product не видят (политика миграции 0123): у
 * них число code_analysis всегда 0, блок показывает его только ролям знаний из кода.
 */
export async function agentNoteCounts(ctx: StaffContext, value: unknown): Promise<AgentNoteCounts> {
  if (ctx?.actor?.type !== 'staff') throw new HdtError('forbidden');
  const { from, to } = parseInput(rangeInput, value);
  return withActor(ctx.actor, async (tx) => {
    const rows = await tx
      .select({ kind: ticketMessages.agentNoteKind, n: sql<number>`count(*)::int` })
      .from(ticketMessages)
      .where(and(eq(ticketMessages.authorType, 'agent'), gte(ticketMessages.createdOn, from), lt(ticketMessages.createdOn, to)))
      .groupBy(ticketMessages.agentNoteKind);
    const counts: AgentNoteCounts = { note: 0, handoff_memo: 0, code_analysis: 0 };
    for (const row of rows) if (row.kind) counts[row.kind] = row.n;
    return counts;
  });
}
