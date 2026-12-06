import 'server-only';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type ClientActor, type SystemActor, withActor } from '@/db/with-actor';
import { CHAT_OPEN_STATUSES, CHAT_SILENCE_MIN } from '../pref';
import { ticketMessages, tickets } from '../schema';
import { setModeTx } from './mode';
import { notifyTicketTx } from './notify';
import { refreshSla } from './sla';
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

const OPEN = [...CHAT_OPEN_STATUSES];
const openList = () => sql.join(OPEN.map((s) => sql`${s}`), sql`, `);

/**
 * Живые чаты, где 10 минут не было публичных сообщений ни одной стороны (CH-40; план C3, решение 8): клиент, которому
 * ответили, получает 10 минут на ответ. Внутренние заметки молчание не прерывают.
 */
export async function silentLiveChatsTx(tx: Tx, now: Date, limit: number): Promise<string[]> {
  const border = new Date(now.getTime() - CHAT_SILENCE_MIN * 60_000).toISOString();
  const result = await tx.execute<{ ticket_id: string }>(sql`
    select t.ticket_id from hdt_tickets t
     where t.mode = 'live' and t.status in (${openList()})
       and coalesce((select max(m.created_on) from hdt_ticket_messages m where m.ticket_id = t.ticket_id and not m.is_internal), t.created_on) < ${border}::timestamptz
     order by t.ticket_id
     limit ${limit}`);
  return result.rows.map((r) => r.ticket_id);
}

/**
 * Чат замолчал: система переводит обращение в обычный режим одной транзакцией с событием и журналом, снимает срок
 * живого чата (срок первого ответа снова по приоритету). Последнее публичное сообщение от сотрудника: клиент мог его
 * не увидеть, письмо и Telegram уходят теперь (CH-40 "ответ придёт уведомлением"). Уже обычное или заговорившее: false.
 */
export async function goAsyncTx(tx: Tx, ticketId: string, now: Date): Promise<boolean> {
  const row = (
    await tx
      .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, mode: tickets.mode, status: tickets.status })
      .from(tickets)
      .where(eq(tickets.ticketId, ticketId))
      .limit(1)
      .for('update')
  )[0];
  if (!row || row.mode !== 'live') return false;
  const [last] = await tx
    .select({ messageId: ticketMessages.messageId, authorType: ticketMessages.authorType, createdOn: ticketMessages.createdOn })
    .from(ticketMessages)
    .where(and(eq(ticketMessages.ticketId, ticketId), eq(ticketMessages.isInternal, false)))
    .orderBy(desc(ticketMessages.createdOn))
    .limit(1);
  if (last && last.createdOn.getTime() > now.getTime() - CHAT_SILENCE_MIN * 60_000) return false;
  await setModeTx(tx, row, 'async', { type: 'system', userId: null });
  await refreshSla(tx, ticketId, now, { liveSlaOn: null });
  if (last?.authorType === 'staff') await notifyTicketTx(tx, { ticketId, kind: 'staff_reply', messageId: last.messageId, actorUserId: null, externalOnly: true });
  return true;
}
