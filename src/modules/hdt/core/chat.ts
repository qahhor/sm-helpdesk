import 'server-only';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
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


/**
 * Живые чаты, где 10 минут не было публичных сообщений ни одной стороны (CH-40; план C3, решение 8): клиент, которому
 * ответили, получает 10 минут на ответ. Внутренние заметки молчание не прерывают.
 */
export async function silentLiveChatsTx(tx: Tx, now: Date, limit: number): Promise<string[]> {
  const border = new Date(now.getTime() - CHAT_SILENCE_MIN * 60_000).toISOString();
  const result = await tx.execute<{ ticket_id: string }>(sql`
    select t.ticket_id from hdt_tickets t
     where t.mode = 'live'
       and coalesce((select max(m.created_on) from hdt_ticket_messages m where m.ticket_id = t.ticket_id and not m.is_internal), t.created_on) < ${border}::timestamptz
     order by t.ticket_id
     limit ${limit}`);
  return result.rows.map((r) => r.ticket_id);
}

/**
 * Живые чаты с организацией, кроме организации exceptOrgId: минутный шаг отбирает чаты организаций, которым чат
 * выключили (решение 0304).
 */
export async function liveChatsTx(tx: Tx, exceptOrgId: string, limit: number): Promise<{ ticketId: string; orgId: string }[]> {
  return tx
    .select({ ticketId: tickets.ticketId, orgId: tickets.orgId })
    .from(tickets)
    .where(and(eq(tickets.mode, 'live'), ne(tickets.orgId, exceptOrgId)))
    .orderBy(tickets.ticketId)
    .limit(limit);
}

/**
 * Чат замолчал: система переводит обращение в обычный режим одной транзакцией с событием и журналом, снимает срок
 * живого чата (срок первого ответа снова по приоритету). Последнее публичное сообщение от сотрудника: клиент мог его
 * не увидеть, письмо и Telegram уходят теперь (CH-40 "ответ придёт уведомлением"). Уже обычное или заговорившее: false.
 * withoutSilence: тот же переход без ожидания 10 минут молчания, для чата организации, которой его выключили
 * (решение 0304).
 */
export async function goAsyncTx(tx: Tx, ticketId: string, now: Date, opts: { withoutSilence?: boolean } = {}): Promise<boolean> {
  const row = (
    await tx
      .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, mode: tickets.mode, status: tickets.status })
      .from(tickets)
      .where(eq(tickets.ticketId, ticketId))
      .limit(1)
      .for('update')
  )[0];
  // Решённый, закрытый или объединённый живой чат тоже становится обычным: иначе ответы в нём навсегда шли бы только
  // в портал (проверка C3, находка 1).
  if (!row || row.mode !== 'live') return false;
  const [last] = await tx
    .select({ messageId: ticketMessages.messageId, authorType: ticketMessages.authorType, createdOn: ticketMessages.createdOn })
    .from(ticketMessages)
    .where(and(eq(ticketMessages.ticketId, ticketId), eq(ticketMessages.isInternal, false)))
    .orderBy(desc(ticketMessages.createdOn))
    .limit(1);
  if (!opts.withoutSilence && last && last.createdOn.getTime() > now.getTime() - CHAT_SILENCE_MIN * 60_000) return false;
  await setModeTx(tx, row, 'async', { type: 'system', userId: null });
  await refreshSla(tx, ticketId, now, { liveSlaOn: null });
  // Последний ответ сотрудника после последнего сообщения клиента ушёл только в портал (живой чат): теперь письмо и
  // Telegram (CH-40). Автоответ правила или ответ Теза после него ответ сотрудника не "закрывает" (проверка C3, находка 1).
  const [lastClient] = await tx
    .select({ createdOn: ticketMessages.createdOn })
    .from(ticketMessages)
    .where(and(eq(ticketMessages.ticketId, ticketId), eq(ticketMessages.isInternal, false), eq(ticketMessages.authorType, 'client')))
    .orderBy(desc(ticketMessages.createdOn))
    .limit(1);
  const [lastStaff] = await tx
    .select({ messageId: ticketMessages.messageId, createdOn: ticketMessages.createdOn })
    .from(ticketMessages)
    .where(and(eq(ticketMessages.ticketId, ticketId), eq(ticketMessages.isInternal, false), eq(ticketMessages.authorType, 'staff')))
    .orderBy(desc(ticketMessages.createdOn))
    .limit(1);
  if (lastStaff && (!lastClient || lastStaff.createdOn > lastClient.createdOn))
    await notifyTicketTx(tx, { ticketId, kind: 'staff_reply', messageId: lastStaff.messageId, actorUserId: null, externalOnly: true });
  return true;
}

export type ChatMessageRow = { messageId: string; authorType: 'client' | 'staff' | 'ai' | 'system'; mine: boolean; isAuto: boolean; body: string; aiPayload: unknown; createdOn: Date; files: number };
/**
 * awaitingSince (план GAME1, решение 0460): время последнего сообщения клиента, если после него нет ответа сотрудника
 * или Теза; первое сообщение чата - описание обращения. Автоответы и системные строки ответом не считаются.
 */
export type ChatTicketRow = { ticketId: string; number: number; mode: 'async' | 'live'; status: string; aiState: string; assigned: boolean; queue: string; priority: string; firstResponseDueOn: Date | null; firstRespondedOn: Date | null; awaitingSince: Date | null };

/**
 * Чат клиента для показа: открытое обращение из чата и его публичные сообщения после указанного (догрузка по сигналу
 * потока, CH-41, CH-42). Только сообщения этого обращения и только публичные; читает база от имени актора (C-I1).
 */
export async function chatViewTx(actor: ClientActor, afterId: string | null, limit: number): Promise<{ ticket: ChatTicketRow; messages: ChatMessageRow[] } | null> {
  const open = await openChatTicket(actor);
  if (!open) return null;
  return withActor(actor, async (tx) => {
    const [t] = await tx
      .select({
        ticketId: tickets.ticketId,
        number: tickets.number,
        mode: tickets.mode,
        status: tickets.status,
        aiState: tickets.aiState,
        assigneeId: tickets.assigneeId,
        queue: tickets.queue,
        priority: tickets.priority,
        firstResponseDueOn: tickets.firstResponseDueOn,
        firstRespondedOn: tickets.firstRespondedOn,
        createdOn: tickets.createdOn,
      })
      .from(tickets)
      .where(and(clientTicketScope(actor), eq(tickets.ticketId, open.ticketId)))
      .limit(1);
    if (!t) return null;
    const [last] = await tx
      .select({ authorType: ticketMessages.authorType, createdOn: ticketMessages.createdOn })
      .from(ticketMessages)
      .where(and(eq(ticketMessages.ticketId, t.ticketId), eq(ticketMessages.isInternal, false), eq(ticketMessages.isAuto, false), ne(ticketMessages.authorType, 'system')))
      .orderBy(desc(ticketMessages.createdOn))
      .limit(1);
    const awaitingSince = !last ? t.createdOn : last.authorType === 'client' ? last.createdOn : null;
    // limit 0: только состояние (полоса чата), сообщения не читаются.
    const result = limit === 0 ? { rows: [] } : await tx.execute<{ message_id: string; author_type: ChatMessageRow['authorType']; author_id: string | null; is_auto: boolean; body: string; ai_payload: unknown; created_on: Date | string; files: number }>(sql`
      select m.message_id, m.author_type, m.author_id, m.is_auto, m.body, m.ai_payload, m.created_on,
             (select count(*)::int from hdt_attachments a where a.message_id = m.message_id and not a.is_internal) as files
        from hdt_ticket_messages m
       where m.ticket_id = ${t.ticketId} and not m.is_internal
         ${afterId ? sql`and (m.created_on, m.message_id) > (select a.created_on, a.message_id from hdt_ticket_messages a where a.ticket_id = ${t.ticketId} and a.message_id = ${afterId}::uuid)` : sql``}
       order by m.created_on, m.message_id
       limit ${limit}`);
    return {
      ticket: {
        ticketId: t.ticketId,
        number: t.number,
        mode: t.mode,
        status: t.status,
        aiState: t.aiState,
        assigned: t.assigneeId !== null,
        queue: t.queue,
        priority: t.priority,
        firstResponseDueOn: t.firstResponseDueOn,
        firstRespondedOn: t.firstRespondedOn,
        awaitingSince,
      },
      messages: result.rows.map((r) => ({
        messageId: r.message_id,
        authorType: r.author_type,
        isAuto: r.is_auto,
        mine: r.author_type === 'client' && r.author_id === actor.userId,
        body: r.body,
        aiPayload: r.ai_payload,
        createdOn: new Date(r.created_on),
        files: r.files,
      })),
    };
  });
}

/** "Клиент печатает" в живом чате: сигнал сотрудникам на этом обращении (k), без записи (ТЗ 19.9, CH-41). */
export async function signalClientTypingTx(actor: ClientActor, ticketId: string): Promise<void> {
  await withActor(actor, (tx) =>
    tx.execute(sql`select pg_notify('hub_tickets', 'k:' || t.ticket_id::text || ':s') from hdt_tickets t where t.ticket_id = ${ticketId} and t.org_id = ${actor.orgId} and t.mode = 'live'`),
  );
}

/** "Поддержка печатает" в живом чате: сигнал клиенту (y), без имени сотрудника и без записи (план C3, решение 11). */
export async function signalSupportTypingTx(tx: Tx, number: number): Promise<void> {
  await tx.execute(sql`select pg_notify('hub_tickets', 'y:' || t.ticket_id::text || ':a') from hdt_tickets t where t.number = ${number} and t.mode = 'live'`);
}
