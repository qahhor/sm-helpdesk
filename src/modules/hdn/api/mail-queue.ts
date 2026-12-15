import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from '@/modules/hdc/api';
import { type InboundQueueRow, inboundPageTx, type OutboxQueueRow, outboxPageTx, queueCountsTx, type QueuePage, retryOutboxTx } from '../core/mail-queue';
import { HdnError } from '../error';
import { MAIL_TEMPLATES } from '../mail/render';
import { parseQueueCursor, QUEUE_CHANNELS, QUEUE_PAGE, RETRY_MAX } from '../mail-queue';

// Модуль hdn, слой api: экран "Очередь писем" (FR-ADM-08; план W9, задачи 1 и 1b). Только администратор портала, как
// вся почта (решение 0019), под актором сотрудника: клиент строк очереди не видит по политикам *_internal_select, а роль
// проверяется здесь. Единственная запись: повтор отправки со свежим входом (политика hdn_outbox_admin_update, решение 0186).

export { retryOutboxTx } from '../core/mail-queue';
export type { InboundQueueKind, InboundQueueRow, OutboxQueueRow, QueuePage } from '../core/mail-queue';
export { MAIL_TEMPLATES } from '../mail/render';
export { QUEUE_CHANNELS, QUEUE_TABS, type QueueChannel, type QueueReason, type QueueTab, REASON_CODES, type ReasonCode } from '../mail-queue';

// Ключ листания проверяется отдельно: неверный ключ даёт первую страницу, а не ошибку (решение 3).
const before = z.string().max(100).optional();
const channel = z.enum(QUEUE_CHANNELS).default('email');
// Поиск (план HDN1, часть Д): часть адреса и получатели по имени или адресу (их находит страница через hdu, не больше
// 200), отбор по шаблону письма.
const outboxInput = z
  .object({
    tab: z.enum(['sent', 'failed']),
    channel,
    before,
    q: z.string().trim().max(200).optional(),
    userIds: z.array(z.uuid()).max(200).optional(),
    template: z.enum(MAIL_TEMPLATES).optional(),
  })
  .strict();
const inboundInput = z.object({ before }).strict();
const countsInput = z.object({ channel }).strict();
const retryInput = z.object({ ids: z.array(z.uuid()).min(1).max(RETRY_MAX) }).strict();

function requireAdmin(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdnError('forbidden');
}

/** Изменение: администратор со входом не старше 15 минут (как настройки почты, ТЗ 14.3, решение 0014). */
function requireFreshAdmin(ctx: StaffContext): void {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdnError('stale_session');
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdnError('invalid_input');
  return parsed.data;
}

/** Исходящие вкладки "Отправленные" или "Ошибки доставки", новые сверху, по 50 строк. С поиском и отбором по шаблону. */
export async function listOutbox(ctx: StaffContext, input: unknown): Promise<QueuePage<OutboxQueueRow>> {
  requireAdmin(ctx);
  const value = parse(outboxInput, input);
  return withActor(ctx.actor, (tx) =>
    outboxPageTx(tx, {
      tab: value.tab,
      channel: value.channel,
      before: parseQueueCursor(value.before),
      limit: QUEUE_PAGE,
      search: value.q ? { text: value.q, userIds: value.userIds ?? [] } : null,
      template: value.template ?? null,
    }),
  );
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

/** "Отправить снова": не больше 50 строк за действие, только не принятые сервисом письма из failed. */
export async function retryOutbox(ctx: StaffContext, input: unknown): Promise<{ retried: number }> {
  requireFreshAdmin(ctx);
  const value = parse(retryInput, input);
  const retried = await withActor(ctx.actor, (tx) => retryOutboxTx(tx, [...new Set(value.ids)]));
  return { retried };
}
