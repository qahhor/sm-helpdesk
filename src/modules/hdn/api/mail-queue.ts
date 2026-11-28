import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { type InboundQueueRow, inboundPageTx, type OutboxQueueRow, outboxPageTx, queueCountsTx, type QueuePage } from '../core/mail-queue';
import { HdnError } from '../error';
import { parseQueueCursor, QUEUE_CHANNELS, QUEUE_PAGE } from '../mail-queue';

// Модуль hdn, слой api: экран "Очередь писем" (FR-ADM-08; план W9, задача 1, решения 1-3). Только администратор
// портала, как вся почта (решение 0019). Только чтение, под актором сотрудника: клиент строк очереди не видит по
// политикам *_internal_select, а роль проверяется здесь.

export type { InboundQueueKind, InboundQueueRow, OutboxQueueRow, QueuePage } from '../core/mail-queue';
export { QUEUE_CHANNELS, QUEUE_TABS, type QueueChannel, type QueueReason, type QueueTab, REASON_CODES, type ReasonCode } from '../mail-queue';

// Ключ листания проверяется отдельно: неверный ключ даёт первую страницу, а не ошибку (решение 3).
const before = z.string().max(100).optional();
const channel = z.enum(QUEUE_CHANNELS).default('email');
const outboxInput = z.object({ tab: z.enum(['sent', 'failed']), channel, before }).strict();
const inboundInput = z.object({ before }).strict();
const countsInput = z.object({ channel }).strict();

function requireAdmin(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdnError('forbidden');
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdnError('invalid_input');
  return parsed.data;
}

/** Исходящие вкладки "Отправленные" или "Ошибки доставки", новые сверху, по 50 строк. */
export async function listOutbox(ctx: StaffContext, input: unknown): Promise<QueuePage<OutboxQueueRow>> {
  requireAdmin(ctx);
  const value = parse(outboxInput, input);
  return withActor(ctx.actor, (tx) => outboxPageTx(tx, { tab: value.tab, channel: value.channel, before: parseQueueCursor(value.before), limit: QUEUE_PAGE }));
}

/** Входящие на проверке: остановленные разбором и письма без разбора дольше 15 минут. */
export async function listInboundReview(ctx: StaffContext, input: unknown): Promise<QueuePage<InboundQueueRow>> {
  requireAdmin(ctx);
  const value = parse(inboundInput, input);
  return withActor(ctx.actor, (tx) => inboundPageTx(tx, { before: parseQueueCursor(value.before), limit: QUEUE_PAGE }));
}

/** Счётчики вкладок за 7 суток: на экране очереди и у ссылки с "Уведомлений и почты". */
export async function mailQueueCounts(ctx: StaffContext, input: unknown): Promise<{ sent: number; failed: number; inbound: number }> {
  requireAdmin(ctx);
  const value = parse(countsInput, input);
  return withActor(ctx.actor, (tx) => queueCountsTx(tx, value.channel));
}
