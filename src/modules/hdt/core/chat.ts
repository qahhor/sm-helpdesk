import 'server-only';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { type ClientActor, type SystemActor, withActor } from '@/db/with-actor';
import { CHAT_OPEN_STATUSES } from '../pref';
import { tickets } from '../schema';
import { setModeTx } from './mode';
import { clientTicketScope } from './tickets';

// Модуль hdt, слой core: онлайн-чат клиента (веха C3, ТЗ 19.9, CH-36; план C3, решения 1 и 2; решение 0268).

/**
 * Открытое обращение, которое продолжает чат: начатое в чате этим же пользователем, не решённое и не закрытое, не
 * объединённое. Другие обращения клиента чат не подхватывает (решение 2).
 */
export async function openChatTicket(actor: ClientActor): Promise<{ ticketId: string; number: number } | null> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ ticketId: tickets.ticketId, number: tickets.number })
      .from(tickets)
      .where(
        and(
          clientTicketScope(actor),
          eq(tickets.authorId, actor.userId),
          eq(tickets.source, 'chat'),
          inArray(tickets.status, [...CHAT_OPEN_STATUSES]),
          isNull(tickets.mergedIntoId),
        ),
      )
      .orderBy(desc(tickets.createdOn))
      .limit(1),
  );
  return rows[0] ?? null;
}

/**
 * Клиент снова написал в чат, ставший обычным обращением (CH-40, "клиент вернулся в чат"): система возвращает режим
 * live одной транзакцией со строкой обращения, событием истории и журналом аудита. Клиент режим не меняет (защитный
 * триггер). Уже живое, решённое или закрытое обращение не меняется: false.
 */
export async function returnChatToLive(system: SystemActor, ticketId: string): Promise<boolean> {
  return withActor(system, async (tx) => {
    const row = (
      await tx
        .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, mode: tickets.mode, status: tickets.status, source: tickets.source })
        .from(tickets)
        .where(eq(tickets.ticketId, ticketId))
        .limit(1)
        .for('update')
    )[0];
    if (!row || row.source !== 'chat' || !(CHAT_OPEN_STATUSES as readonly string[]).includes(row.status)) return false;
    return setModeTx(tx, row, 'live', { type: 'system', userId: null });
  });
}
