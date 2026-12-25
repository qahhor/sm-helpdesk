import 'server-only';
import { signalSupportTypingTx } from './chat';
import { and, desc, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { MentionPick } from '@/lib/mentions';
import { type StaffActor, withActor } from '@/db/with-actor';
import { emitEventTx, replyChannels } from '@/modules/hdc/api';
import { HdtError } from '../error';
import { ATTACHABLE_SCAN_STATUSES, DEVELOPMENT_ROLES, type PresenceMode, PRESENCE_TTL_SEC, type TicketStatus } from '../pref';
import { attachments, mentions, messageOriginals, replyDrafts, ticketMessages, ticketPresence, tickets } from '../schema';
import { findMentions } from '../util';
import { assertCanWrite, changeAssigneeTx, changeStatusTx, flushTicketTx, lockAgentTicket, markPickedUpTx, stageTicket } from './agent-actions';
import { staffRepliedPatch, staffRepliedTx } from './ai';
import { type ChangeSummary, changesSinceTx, hasChanges, latestEntryTx } from './changes';
import { notifyTicketTx } from './notify';
import { chatPilot, takeChatTx } from './contacts';
import { withActorForTicket } from './notice-identity';

// Модуль hdt, слой core: ответ клиенту и внутренняя заметка сотрудника, черновик, присутствие
// (FR-AG-03, FR-AG-12, FR-AG-21, FR-SLA-04, UX-A-05..07; план M3, задача 8, решения 6 и 10).

/** Что изменили другие после того, как агент открыл обращение (FR-AG-12, UX-A-06). */
export type { ChangeSummary } from './changes';

export type StaffMessage = {
  number: number;
  body: string;
  internal: boolean;
  mentionPicks: MentionPick[];
  attachmentIds: string[];
  waitForClient: boolean;
  seenVersion: Date;
  /** Канал ответа (веха C0, CH-11): диалог канала или null, "только портал". */
  channelThreadId?: string | null;
  /** Проверенный сотрудником машинный перевод (CMP1-1, часть В): body это перевод, original текст до перевода. */
  translation?: { original: string; locale: 'ru' | 'uz' | 'en'; mark: string } | null;
};

/** Отказ несёт версию: последнюю запись переписки и истории. С ней агент может отправить, уже зная, что изменилось. */
export type PostResult = { ok: true; ticketId: string } | { ok: false; changed: ChangeSummary; version: string };

/**
 * Ответ клиенту или заметка одной транзакцией. Если обращение изменили другие после seenVersion, ничего не
 * сохраняется и возвращается сводка. Ответ клиенту: первый останавливает срок первого ответа, снимает "клиент ждёт",
 * новое обращение берёт ответивший (если исполнителя нет) и ставит "В работе"; флажок ставит "Ждём вашего ответа".
 * Заметка сроки не трогает, её файлы внутренние, "@имя" и "@L2" (вся линия, решение 0530) создают упоминания. Черновик автора удаляется.
 */
export async function postStaffMessageTx(
  actor: StaffActor,
  input: StaffMessage,
  people: { myName: string; mentionable: readonly { userId: string; name: string; role?: string }[] },
): Promise<PostResult> {
  assertCanWrite(actor);
  // Получатели письма об ответе читаются до транзакции (проверка качества, Q2).
  const pilot = input.internal ? [] : await chatPilot(actor);
  return withActorForTicket(actor, { number: input.number }, async (tx) => {
    const ticket = await lockAgentTicket(tx, input.number, actor);
    // В объединённом клиенту не отвечают: он продолжает в основном (решение 4). Заметка остаётся можно.
    if (ticket.mergedIntoId && !input.internal) throw new HdtError('merged');
    const changed = await changesSinceTx(tx, ticket.ticketId, input.seenVersion, actor.userId);
    if (hasChanges(changed)) return { ok: false, changed, version: await latestEntryTx(tx, ticket.ticketId) };
    // Перевод ответа (CMP1-1, часть В; решение 0350): только на язык обращения; клиент получает перевод с пометкой о
    // машинном переводе на своём языке, оригинал сотрудника ложится в hdt_message_originals и клиенту не виден.
    const translation = input.internal ? null : (input.translation ?? null);
    if (translation) {
      const [own] = await tx.select({ locale: tickets.locale }).from(tickets).where(eq(tickets.ticketId, ticket.ticketId)).limit(1);
      if (own?.locale !== translation.locale) throw new HdtError('invalid_input');
    }
    const body = translation ? `${input.body}\n\n${translation.mark}` : input.body;
    if (body.length > 20_000) throw new HdtError('invalid_input');
    if (!input.internal) await takeChatTx(tx, actor, ticket, pilot);
    const [message] = await tx
      .insert(ticketMessages)
      .values({ orgId: ticket.orgId, ticketId: ticket.ticketId, authorId: actor.userId, authorType: 'staff', body, isInternal: input.internal })
      .returning({ messageId: ticketMessages.messageId });
    if (!message) throw new Error('hdt: сообщение не сохранено');
    if (translation)
      await tx.insert(messageOriginals).values({ messageId: message.messageId, orgId: ticket.orgId, ticketId: ticket.ticketId, body: translation.original, translatedTo: translation.locale, reviewedBy: actor.userId });
    if (input.attachmentIds.length > 0) {
      const attached = await tx
        .update(attachments)
        .set({ ticketId: ticket.ticketId, messageId: message.messageId, isInternal: input.internal })
        .where(
          and(
            inArray(attachments.attachmentId, input.attachmentIds),
            eq(attachments.uploaderId, actor.userId),
            eq(attachments.orgId, ticket.orgId),
            isNull(attachments.ticketId),
            inArray(attachments.scanStatus, ATTACHABLE_SCAN_STATUSES),
          ),
        )
        .returning({ attachmentId: attachments.attachmentId });
      if (attached.length !== input.attachmentIds.length) throw new HdtError('file_unavailable');
    }
    if (input.internal) {
      if (input.mentionPicks.some((pick) => pick.userId === actor.userId)) throw new HdtError('invalid_input', { fields: ['mentionPicks'] });
      const mentioned = findMentions(input.body, people.mentionable, input.mentionPicks).filter((userId) => userId !== actor.userId);
      if (mentioned.length > 0) {
        await tx.insert(mentions).values(mentioned.map((userId) => ({ messageId: message.messageId, userId })));
        await notifyTicketTx(tx, { ticketId: ticket.ticketId, kind: 'mention', actorUserId: actor.userId, mentioned, authorName: people.myName });
      }
      // Заметка это действие с обращением: пометка "вернулось из отложенных" снимается.
      await flushTicketTx(tx, ticket);
    } else {
      stageTicket(ticket, { firstRespondedOn: sql`coalesce(${tickets.firstRespondedOn}, now())`, clientWaitingSince: null });
      // Ответ берёт новое обращение на своей линии (решение 6): ответ первой линии на переданное второй не забирает его.
      const ownLine = ticket.queue === 'l1' || (DEVELOPMENT_ROLES as readonly string[]).includes(actor.staffRole);
      if (!ticket.assigneeId && ticket.status === 'new' && ownLine) await changeAssigneeTx(tx, actor, ticket, actor.userId, people.myName);
      const target: TicketStatus | null = input.waitForClient ? 'waiting_customer' : ticket.status === 'new' ? 'in_progress' : null;
      if (target && target !== ticket.status) await changeStatusTx(tx, actor, ticket, target);
      // Обращение уже ждёт, а сотрудник задал новый вопрос: напоминание и автозакрытие считаются заново (HDT2, Б20). Момент
      // ставит триггер базы, своё значение он не принимает (миграция 0626).
      else if (target === 'waiting_customer') stageTicket(ticket, { waitingCustomerSince: sql`now()` });
      // Сотрудник ведёт разговор сам: помощник больше не отвечает поверх него (HDA1, часть Б, решение 0564).
      const aiStopped = ticket.aiState === 'active';
      if (aiStopped) stageTicket(ticket, staffRepliedPatch(new Date()));
      // Ответ, исполнитель, статус, сроки и состояние помощника: одно обновление строки обращения (аудит 23.11.2026, находка P8).
      await flushTicketTx(tx, ticket);
      if (aiStopped) await staffRepliedTx(tx, { ticketId: ticket.ticketId, orgId: ticket.orgId, staffUserId: actor.userId });
      await markPickedUpTx(tx, actor, ticket);
      // Ответ в выбранный канал (веха C0, CH-11): строка очереди в этой же транзакции. Канал недоступен: ответ не
      // сохраняется, сотрудник видит причину и выбирает другой канал.
      let channelReply: { outboxId: string; userId: string } | undefined;
      if (input.channelThreadId) {
        const own = (await tx.select({ authorId: tickets.authorId, locale: tickets.locale, visibility: tickets.visibility }).from(tickets).where(eq(tickets.ticketId, ticket.ticketId)).limit(1))[0];
        if (!own) throw new HdtError('not_found');
        const queued = await replyChannels().enqueueReplyTx(tx, {
          ticketId: ticket.ticketId,
          authorId: own.authorId,
          messageId: message.messageId,
          threadId: input.channelThreadId,
          locale: own.locale as 'ru' | 'uz' | 'en',
          visibility: own.visibility,
          orgId: ticket.orgId,
        });
        if (!queued) throw new HdtError('channel_unavailable');
        channelReply = { outboxId: queued.outboxId, userId: own.authorId };
      }
      // Одно письмо об ответе, даже если тем же действием поставлено "Ждём вашего ответа" (решение 6).
      await notifyTicketTx(tx, { ticketId: ticket.ticketId, kind: 'staff_reply', actorUserId: actor.userId, messageId: message.messageId, ...(channelReply ? { channelReply } : {}) });
      // Событие для правил автоматизации (FR-AUTO-02): только публичный ответ, заметка событий не пишет.
      await emitEventTx(tx, { orgId: ticket.orgId, ticketId: ticket.ticketId, kind: 'staff_replied', payload: { messageId: message.messageId } });
    }
    await tx.delete(replyDrafts).where(and(eq(replyDrafts.ticketId, ticket.ticketId), eq(replyDrafts.userId, actor.userId)));
    return { ok: true, ticketId: ticket.ticketId };
  });
}

async function ticketIdOf(tx: Tx, number: number): Promise<string> {
  const [row] = await tx.select({ ticketId: tickets.ticketId }).from(tickets).where(eq(tickets.number, number)).limit(1);
  if (!row) throw new HdtError('not_found');
  return row.ticketId;
}

/** Сколько дней хранится несохранённый в ответ черновик (HDT2, М24). */
const DRAFT_KEEP_DAYS = 30;

/** Черновик сотрудника (FR-AG-21): пустой текст удаляет черновик. */
export async function saveDraftTx(actor: StaffActor, number: number, body: string, internal: boolean, mentionPicks: MentionPick[]): Promise<void> {
  assertCanWrite(actor);
  await withActor(actor, async (tx) => {
    const ticketId = await ticketIdOf(tx, number);
    // Свои черновики, забытые больше DRAFT_KEEP_DAYS дней, удаляет сам автор (HDT2, М24): удалять чужие черновики
    // политика RLS не даёт никому, кроме автора, а фоновой задаче для этого пришлось бы её расширять.
    await tx.delete(replyDrafts).where(and(eq(replyDrafts.userId, actor.userId), lt(replyDrafts.modifiedOn, sql`now() - make_interval(days => ${DRAFT_KEEP_DAYS})`)));
    // Отложенное сохранение опоздало и принесло уже отправленный текст: черновик не воскрешается (FR-AG-21).
    const [last] = await tx
      .select({ body: ticketMessages.body, internal: ticketMessages.isInternal, id: ticketMessages.messageId })
      .from(ticketMessages)
      .where(and(eq(ticketMessages.ticketId, ticketId), eq(ticketMessages.authorId, actor.userId)))
      .orderBy(desc(ticketMessages.createdOn))
      .limit(1);
    if (last?.body === body && last.internal === internal) {
      const sent = mentionPicks.length ? await tx.select({ id: mentions.userId }).from(mentions).where(eq(mentions.messageId,last.id)) : [];
      // Тот же текст мог быть адресован другому тёзке. Запоздалый дубль не удаляет новый черновик.
      if (mentionPicks.every((pick) => sent.some((row) => row.id === pick.userId))) return;
    }
    if (body.length === 0) {
      await tx.delete(replyDrafts).where(and(eq(replyDrafts.ticketId, ticketId), eq(replyDrafts.userId, actor.userId)));
      return;
    }
    await tx
      .insert(replyDrafts)
      .values({ ticketId, userId: actor.userId, body, isInternal: internal, mentionPicks })
      .onConflictDoUpdate({ target: [replyDrafts.ticketId, replyDrafts.userId], set: { body, isInternal: internal, mentionPicks } });
  });
}

export async function loadDraftTx(actor: StaffActor, number: number) {
  return withActor(actor, async (tx) => {
    const [row] = await tx
      .select({ body: replyDrafts.body, internal: replyDrafts.isInternal, savedOn: replyDrafts.modifiedOn, mentionPicks: replyDrafts.mentionPicks })
      .from(replyDrafts)
      .innerJoin(tickets, eq(tickets.ticketId, replyDrafts.ticketId))
      .where(and(eq(tickets.number, number), eq(replyDrafts.userId, actor.userId)));
    return row ?? null;
  });
}

/** Отметка "открыл" или "печатает" на 60 секунд (решение 10). Отмечаться может любой сотрудник, в том числе product. */
export async function touchPresenceTx(actor: StaffActor, number: number, mode: PresenceMode, reply = false): Promise<void> {
  await withActor(actor, async (tx) => {
    const ticketId = await ticketIdOf(tx, number);
    if (mode === 'typing' && reply && actor.staffRole !== 'product') await signalSupportTypingTx(tx, number);
    const expiresOn = sql`now() + make_interval(secs => ${PRESENCE_TTL_SEC})`;
    await tx
      .insert(ticketPresence)
      .values({ ticketId, userId: actor.userId, mode, expiresOn })
      .onConflictDoUpdate({ target: [ticketPresence.ticketId, ticketPresence.userId], set: { mode, expiresOn } });
  });
}

/**
 * Отметка присутствия и список коллег одной командой (аудит 23.11.2026, находка P12): страница обращения вызывает
 * это раз в 10 секунд на каждую открытую вкладку. Обращения с таким номером нет: отметка не создаётся, список пуст.
 */
export async function syncPresenceTx(actor: StaffActor, number: number, mode: PresenceMode, reply = false): Promise<{ userId: string; mode: PresenceMode }[]> {
  const result = await withActor(actor, async (tx) => {
    // Публичный ответ в живом чате: клиент видит "поддержка печатает" без имени (C3, решение 11). Заметку не видит.
    if (mode === 'typing' && reply && actor.staffRole !== 'product') await signalSupportTypingTx(tx, number);
    return tx.execute<{ user_id: string; mode: PresenceMode }>(sql`
      with ticket as (select ticket_id from hdt_tickets where number = ${number}),
      mine as (
        insert into hdt_ticket_presence (ticket_id, user_id, mode, expires_on)
        select ticket_id, ${actor.userId}::uuid, ${mode}, now() + make_interval(secs => ${PRESENCE_TTL_SEC}) from ticket
        on conflict (ticket_id, user_id) do update set mode = excluded.mode, expires_on = excluded.expires_on
        returning ticket_id
      )
      select p.user_id, p.mode
        from hdt_ticket_presence p
        join ticket using (ticket_id)
       where p.user_id <> ${actor.userId}::uuid and p.expires_on > now()
       order by p.created_on`);
  });
  return result.rows.map((row) => ({ userId: row.user_id, mode: row.mode }));
}

/** Другие сотрудники с действующей отметкой на этом обращении. */
export async function listPresenceTx(actor: StaffActor, number: number): Promise<{ userId: string; mode: PresenceMode }[]> {
  return withActor(actor, (tx) =>
    tx
      .select({ userId: ticketPresence.userId, mode: ticketPresence.mode })
      .from(ticketPresence)
      .innerJoin(tickets, eq(tickets.ticketId, ticketPresence.ticketId))
      .where(and(eq(tickets.number, number), ne(ticketPresence.userId, actor.userId), gt(ticketPresence.expiresOn, sql`now()`)))
      .orderBy(ticketPresence.createdOn),
  );
}
