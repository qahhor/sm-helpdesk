import 'server-only';
import { and, desc, eq, gt, inArray, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import { containsText } from '@/db/contains';
import { writeAudit } from '@/modules/hdc/api';
import type { Tx } from '@/db/client';
import { HdnError } from '../error';
import { formatQueueCursor, INBOUND_STALE_MIN, QUEUE_COUNT_DAYS, type QueueChannel, type QueueCursor, type QueueReason, queueReason, REASON_MAX, RETRY_MAX_AGE_DAYS } from '../mail-queue';
import { emailInbound, type InboundClass, outbox, type OutboxStatus } from '../schema';

// Модуль hdn, слой core: запросы экрана "Очередь писем" (FR-ADM-08; план W9, задача 1, решения 1-3). Читает под
// актором вызывающего по политикам *_internal_select. Колонки payload, headers и raw_ref не выбираются никогда:
// в них текст переписки и ссылка на исходное письмо (решение 2).

export type OutboxTab = 'sent' | 'failed';

export type OutboxQueueRow = {
  outboxId: string;
  createdOn: Date;
  channel: QueueChannel;
  template: string;
  recipientKind: 'user' | 'oncall' | 'thread';
  recipientUserId: string | null;
  /** Адрес только у строки дежурных. У пользователя имя подставляет страница, адрес не показывается. */
  recipient: string | null;
  ticketId: string | null;
  status: OutboxStatus;
  attempts: number;
  reason: QueueReason | null;
  /** Можно отправить снова: не доставлено, почтовый сервис письмо не принимал, строка моложе 7 суток и у строки
   * Telegram не ушло запасное письмо (решение 0186). */
  retryable: boolean;
};

export type InboundQueueKind = 'review' | 'rate_limited' | 'spam' | 'stale';

export type InboundQueueRow = {
  inboundId: string;
  receivedOn: Date;
  fromAddress: string;
  subject: string;
  kind: InboundQueueKind;
  ticketId: string | null;
};

export type QueuePage<T> = { rows: T[]; next: string | null };

const HELD: InboundClass[] = ['review', 'rate_limited', 'spam'];

/** Отправленные: принятые сервисом, доставленные и пропущенные. Задержанное письмо уходит во вкладку ошибок. */
function sentWhere(): SQL {
  return and(
    inArray(outbox.status, ['sent', 'delivered', 'skipped']),
    sql`not (${outbox.status} = 'sent' and ${outbox.lastError} is not distinct from 'delayed')`,
  ) as SQL;
}

/** Ошибки доставки: не доставлено, ждёт повтора после сбоя, задержано почтовым сервисом. */
function failedWhere(): SQL {
  return or(
    eq(outbox.status, 'failed'),
    and(eq(outbox.status, 'queued'), isNotNull(outbox.lastError)),
    and(eq(outbox.status, 'sent'), eq(outbox.lastError, 'delayed')),
  ) as SQL;
}

/** Входящие на проверке: остановленные разбором и письма без разбора дольше 15 минут. */
function inboundWhere(): SQL {
  return or(
    inArray(emailInbound.classification, HELD),
    and(isNull(emailInbound.classification), isNull(emailInbound.processedOn), sql`${emailInbound.createdOn} < now() - make_interval(mins => ${INBOUND_STALE_MIN})`),
  ) as SQL;
}

/** Строка моложе предела повтора (решение 0186 п. 5; то же проверяет триггер t_hdn_outbox_retry_guard). */
const fresh = () => sql<boolean>`(${outbox.createdOn} > now() - make_interval(days => ${RETRY_MAX_AGE_DAYS}))`;
/** Вместо строки Telegram уже ушло запасное письмо: принято сервисом или доставлено. По индексу hdn_outbox_i8. */
const fallbackSent = () =>
  // Внешняя строка названа таблицей явно: в запросе по одной таблице drizzle пишет колонку без имени таблицы, и внутри
  // подзапроса она означала бы колонку e.
  sql<boolean>`(hdn_outbox.channel = 'telegram' and exists (select 1 from hdn_outbox e where e.fallback_for = hdn_outbox.outbox_id and (e.sent_on is not null or e.status in ('sent', 'delivered'))))`;

/** Время ключа листания: точное до микросекунды, без чисел с плавающей точкой. */
const cursorMoment = (cursor: QueueCursor) => sql`(timestamptz 'epoch' + ${cursor.micros}::bigint * interval '1 microsecond')`;
const micros = (column: SQL | typeof outbox.createdOn | typeof emailInbound.receivedOn) => sql<string>`(extract(epoch from ${column}) * 1000000)::bigint::text`;

/**
 * search: часть адреса в колонке recipient (адрес, на который письмо ушло) или получатели из списка (имя или адрес
 * человека нашла страница; так находятся и письма, которые ещё не уходили). Адрес пользователя на экран не выходит.
 */
export async function outboxPageTx(
  tx: Tx,
  input: { tab: OutboxTab; channel: QueueChannel; before: QueueCursor | null; limit: number; search?: { text: string; userIds: string[] } | null; template?: string | null },
): Promise<QueuePage<OutboxQueueRow>> {
  const search = input.search
    ? or(containsText(outbox.recipient, input.search.text), input.search.userIds.length > 0 ? inArray(outbox.recipientUserId, input.search.userIds) : undefined)
    : undefined;
  const rows = await tx
    .select({
      outboxId: outbox.outboxId,
      createdOn: outbox.createdOn,
      micros: micros(outbox.createdOn),
      channel: outbox.channel,
      template: outbox.template,
      recipientKind: outbox.recipientKind,
      recipientUserId: outbox.recipientUserId,
      recipient: outbox.recipient,
      ticketId: outbox.ticketId,
      status: outbox.status,
      attempts: outbox.attempts,
      lastError: outbox.lastError,
      sentOn: outbox.sentOn,
      fresh: fresh(),
      fallbackSent: fallbackSent(),
    })
    .from(outbox)
    .where(
      and(
        eq(outbox.channel, input.channel),
        input.tab === 'sent' ? sentWhere() : failedWhere(),
        search,
        input.template ? eq(outbox.template, input.template) : undefined,
        input.before ? sql`(${outbox.createdOn}, ${outbox.outboxId}) < (${cursorMoment(input.before)}, ${input.before.id}::uuid)` : undefined,
      ),
    )
    .orderBy(desc(outbox.createdOn), desc(outbox.outboxId))
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    rows: page.map((row) => ({
      outboxId: row.outboxId,
      createdOn: row.createdOn,
      // Выборка идёт по одному каналу экрана (почта или Telegram): строки каналов этапа 3 сюда не попадают.
      channel: input.channel,
      template: row.template,
      recipientKind: row.recipientKind,
      recipientUserId: row.recipientUserId,
      recipient: row.recipientKind === 'oncall' ? row.recipient : null,
      ticketId: row.ticketId,
      status: row.status,
      attempts: row.attempts,
      reason: queueReason(row.lastError),
      retryable: row.status === 'failed' && row.sentOn === null && row.fresh && !row.fallbackSent,
    })),
    next: rows.length > input.limit && last ? formatQueueCursor(last.micros, last.outboxId) : null,
  };
}

export async function inboundPageTx(tx: Tx, input: { before: QueueCursor | null; limit: number }): Promise<QueuePage<InboundQueueRow>> {
  const rows = await tx
    .select({
      inboundId: emailInbound.inboundId,
      receivedOn: emailInbound.receivedOn,
      micros: micros(emailInbound.receivedOn),
      fromAddress: emailInbound.fromAddress,
      subject: sql<string>`left(${emailInbound.subject}, ${REASON_MAX})`,
      classification: emailInbound.classification,
      ticketId: emailInbound.ticketId,
    })
    .from(emailInbound)
    .where(
      and(
        inboundWhere(),
        input.before ? sql`(${emailInbound.receivedOn}, ${emailInbound.inboundId}) < (${cursorMoment(input.before)}, ${input.before.id}::uuid)` : undefined,
      ),
    )
    .orderBy(desc(emailInbound.receivedOn), desc(emailInbound.inboundId))
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    rows: page.map((row) => ({
      inboundId: row.inboundId,
      receivedOn: row.receivedOn,
      fromAddress: row.fromAddress,
      subject: row.subject,
      kind: row.classification === 'review' || row.classification === 'rate_limited' || row.classification === 'spam' ? row.classification : 'stale',
      ticketId: row.ticketId,
    })),
    next: rows.length > input.limit && last ? formatQueueCursor(last.micros, last.inboundId) : null,
  };
}

/** Строк каждой вкладки за последние 7 суток. Входящие только почтой: канал на них не влияет. */
export async function queueCountsTx(tx: Tx, channel: QueueChannel): Promise<{ sent: number; failed: number; inbound: number }> {
  const since = sql`now() - make_interval(days => ${QUEUE_COUNT_DAYS})`;
  const [out] = await tx
    .select({
      sent: sql<number>`count(*) filter (where ${sentWhere()})::int`,
      failed: sql<number>`count(*) filter (where ${failedWhere()})::int`,
    })
    .from(outbox)
    .where(and(eq(outbox.channel, channel), gt(outbox.createdOn, since)));
  const [inb] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(emailInbound)
    .where(and(inboundWhere(), gt(emailInbound.receivedOn, since)));
  return { sent: out?.sent ?? 0, failed: out?.failed ?? 0, inbound: inb?.n ?? 0 };
}

/**
 * Повтор отправки (план W9, задача 1b; решение 0186): не принятые сервисом письма из failed снова в очередь с нулём
 * попыток, запись outbox.retried на каждую строку в той же транзакции. Строку не в failed и письмо, принятое сервисом
 * (отказ, жалоба), не трогает: так же решает политика hdn_outbox_admin_update. Строка старше 7 суток (retry_expired)
 * и строка Telegram, вместо которой ушло запасное письмо (retry_fallback_sent), отменяют всё действие: экран такие
 * строки повторить не предлагает (решение 0186 п. 5, триггер t_hdn_outbox_retry_guard). Возвращает, сколько строк вернулось.
 */
export async function retryOutboxTx(tx: Tx, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await tx
    .select({ outboxId: outbox.outboxId, attempts: outbox.attempts, fresh: fresh(), fallbackSent: fallbackSent() })
    .from(outbox)
    .where(and(inArray(outbox.outboxId, [...ids]), eq(outbox.status, 'failed'), isNull(outbox.sentOn)))
    .for('update');
  if (rows.length === 0) return 0;
  if (rows.some((row) => !row.fresh)) throw new HdnError('retry_expired');
  if (rows.some((row) => row.fallbackSent)) throw new HdnError('retry_fallback_sent');
  const updated = await tx
    .update(outbox)
    .set({ status: 'queued', attempts: 0, nextAttemptOn: sql`now()` })
    .where(and(inArray(outbox.outboxId, rows.map((row) => row.outboxId)), eq(outbox.status, 'failed'), isNull(outbox.sentOn)))
    .returning({ outboxId: outbox.outboxId });
  const done = new Set(updated.map((row) => row.outboxId));
  for (const row of rows)
    if (done.has(row.outboxId)) await writeAudit(tx, { action: 'outbox.retried', objectType: 'outbox', objectId: row.outboxId, diff: { from: 'failed', to: 'queued', attempts: row.attempts } });
  return done.size;
}
