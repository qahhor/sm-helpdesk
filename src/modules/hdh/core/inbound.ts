import 'server-only';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type ClientActor, type SystemActor, withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { consumeRateLimit, enqueue, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { enqueueThreadTx, markThreadDeliveryTx, wakeOutbox } from '@/modules/hdn/api/outbox';
import {
  appendChannelMessage,
  CHANNEL_FILES_MAX,
  channelFileType,
  type ChannelIntakeHooks,
  type ChannelTicketBrief,
  type IntakeFile,
  newChannelTicket,
  ownTicketBriefs,
  ticketBriefs,
} from '@/modules/hdt/api/channel-intake';
import { type ChannelSender, resolveChannelSender } from '@/modules/hdu/api/channel-senders';
import { replyRole } from '@/modules/hdu/api/recipients';
import type { ChannelAccount, ChannelAdapter, InboundEvent } from '../adapter';
import { adapterFor } from '../adapters';
import type { ChannelNotice } from '../notice-text';
import {
  ACTIVE_WITHIN_MS,
  ASK_TICKETS_MAX,
  CHANNEL_OF_KIND,
  CHOICE_PREFIX,
  COMMANDS,
  IDENTITY_OF_KIND,
  INBOUND_KEEP_DAYS,
  INBOUND_MAX_ATTEMPTS,
  type InboundResult,
  MESSAGE_BODY_MAX,
  MESSAGING_KINDS,
  type MessagingKind,
  SOURCE_OF_KIND,
  STALE_EVENT_MS,
  TITLE_MAX,
} from '../pref';
import { channelAccounts, channelInbound, channelMessageRefs, channelThreads, ticketChannelLinks } from '../schema';
import { accountById } from './accounts';

// Модуль hdh, слой core: разбор входящего события канала (ТЗ 19.6, шаги 2-8; CH-12, CH-13, CH-14, CH-18, CH-20;
// план C0, решения 6-11, 16, 17). Вебхук только записал сырое событие; здесь фоновый процесс приводит его к общему
// виду, находит диалог и отправителя, выбирает обращение и передаёт сообщение модулю обращений. Отметка разбора
// ставится в той же транзакции, что пишет сообщение: повтор задачи ничего не дублирует.

type Row = typeof channelInbound.$inferSelect;
type Thread = typeof channelThreads.$inferSelect;
type Ctx = { system: SystemActor; row: Row; account: ChannelAccount & { kind: MessagingKind }; adapter: ChannelAdapter; ev: InboundEvent; thread: Thread };
type Sender = Exclude<ChannelSender, { state: 'none' }>;
type Locale = 'ru' | 'uz' | 'en';

const isMessaging = (kind: string): kind is MessagingKind => (MESSAGING_KINDS as readonly string[]).includes(kind);
const cut = (text: string, max: number) => {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('') : text;
};

// --- Приём ---

/**
 * Записывает событие один раз (CH-13). null: такое событие аккаунта уже есть, повтор. Повтор события, которое ещё не
 * разобрано (задача не поставилась или истекла), ставит задачу снова: канал повторяет доставку, событие не теряется.
 */
export async function insertInboundOnce(system: SystemActor, accountId: string, externalEventId: string, raw: unknown, occurredOn: Date | null): Promise<string | null> {
  const { id, retry } = await withActor(system, async (tx) => {
    const inserted = await tx
      .insert(channelInbound)
      .values({ accountId, externalEventId, raw, occurredOn })
      .onConflictDoNothing({ target: [channelInbound.accountId, channelInbound.externalEventId] })
      .returning({ inboundId: channelInbound.inboundId });
    // Отметка приёма не чаще раза в минуту: строка аккаунта не становится горячей под потоком событий.
    if (inserted.length > 0)
      await tx
        .update(channelAccounts)
        .set({ lastInboundOn: sql`now()` })
        .where(and(eq(channelAccounts.accountId, accountId), sql`(${channelAccounts.lastInboundOn} is null or ${channelAccounts.lastInboundOn} < now() - interval '1 minute')`));
    if (inserted[0]) return { id: inserted[0].inboundId, retry: null };
    const existing = (
      await tx
        .select({ inboundId: channelInbound.inboundId })
        .from(channelInbound)
        .where(and(eq(channelInbound.accountId, accountId), eq(channelInbound.externalEventId, externalEventId), isNull(channelInbound.processedOn), isNull(channelInbound.result)))
        .limit(1)
    )[0];
    return { id: null, retry: existing?.inboundId ?? null };
  });
  const queued = id ?? retry;
  if (queued) await enqueue('channel.inbound', { inboundId: queued });
  return id;
}

/**
 * Обход неразобранных событий (19.20 "сообщение не теряется"): строка без итога старше 5 минут снова получает задачу,
 * пока попыток меньше предела. Задача одна на событие (ключ inboundId), повтор ничего не дублирует.
 */
export async function requeueStaleInbound(system: SystemActor, now: Date): Promise<number> {
  const before = new Date(now.getTime() - 5 * 60_000);
  const rows = await withActor(system, (tx) =>
    tx
      .select({ inboundId: channelInbound.inboundId })
      .from(channelInbound)
      .where(and(isNull(channelInbound.processedOn), isNull(channelInbound.result), lt(channelInbound.receivedOn, before), lt(channelInbound.attempts, INBOUND_MAX_ATTEMPTS + 1)))
      .limit(200),
  );
  for (const row of rows) await enqueue('channel.inbound', { inboundId: row.inboundId });
  return rows.length;
}

// --- Разбор ---

export async function processInbound(system: SystemActor, inboundId: string): Promise<InboundResult | null> {
  const row = await withActor(system, async (tx) => {
    const current = (await tx.select().from(channelInbound).where(eq(channelInbound.inboundId, inboundId)).limit(1))[0];
    if (!current || current.processedOn || current.result === 'awaiting_choice') return current ?? null;
    await tx.update(channelInbound).set({ attempts: sql`least(${channelInbound.attempts} + 1, 20)` }).where(eq(channelInbound.inboundId, inboundId));
    return { ...current, attempts: current.attempts + 1 };
  });
  if (!row) return null;
  if (row.processedOn || row.result === 'awaiting_choice') return row.result;
  if (row.attempts > INBOUND_MAX_ATTEMPTS) return finishRow(system, row, 'failed');

  const account = await accountById(system, row.accountId);
  const adapter = account && isMessaging(account.kind) ? adapterFor(account.kind) : null;
  const ev = adapter?.parse(row.raw)[0];
  if (!account || !adapter || !ev || !isMessaging(account.kind)) return finishRow(system, row, 'ignored');
  const messaging = { ...account, kind: account.kind };
  if (ev.kind === 'delivery') {
    await applyDelivery(system, messaging, ev);
    return finishRow(system, row, 'delivery');
  }
  // Событие старше суток по времени канала (C-T2): повтор старого события ничего не создаёт.
  if (Date.now() - ev.occurredAt.getTime() > STALE_EVENT_MS) return finishRow(system, row, 'stale');
  const thread = await ensureThread(system, messaging.accountId, ev);
  const ctx: Ctx = { system, row, account: messaging, adapter, ev, thread };

  // Выключенный канал (CH-20): событие записано, отправителю ссылка на портал не чаще раза в час, сообщения нет.
  if (account.status === 'disabled') {
    const tell = (await consumeRateLimit(`channel:disabled:${thread.threadId}`, RATE_RULES.channelDisabledNotice)).allowed;
    return finish(ctx, 'disabled', tell ? [{ notice: 'disabled' }] : []);
  }
  // Группы (C2): без явного действия ничего не обрабатывается, явные действия появятся в вехе C2.
  if (thread.kind === 'group') return finish(ctx, 'ignored');

  // Предел на отправителя (C-T9) до опознания и до любого ответа бота. Считает событие один раз: повтор задачи после
  // сбоя предел не расходует.
  if (await firstAttempt(row.inboundId)) {
    const limit = await consumeRateLimit(rateKey('channel:sender', `${messaging.accountId}:${ev.sender.externalId}`), RATE_RULES.channelPerSender);
    if (!limit.allowed) return finish(ctx, 'rate_limited');
  }
  const found = await resolveChannelSender({
    kind: IDENTITY_OF_KIND[messaging.kind],
    externalId: ev.sender.externalId,
    ...(ev.sender.displayName ? { displayName: ev.sender.displayName } : {}),
  });
  if (thread.userId !== found.userId) await setThreadUser(system, thread.threadId, found.userId);
  if (found.state === 'none') {
    const tell = (await consumeRateLimit(`channel:no-access:${thread.threadId}`, RATE_RULES.channelDisabledNotice)).allowed;
    return finish(ctx, 'ignored', tell ? [{ notice: 'no_access' }] : []);
  }
  const sender = found;
  if (ev.kind === 'command') return runCommand(ctx, sender);
  if (ev.kind === 'button') return runChoice(ctx, sender);
  return intoTicket(ctx, sender, null);
}

async function firstAttempt(inboundId: string): Promise<boolean> {
  return (await consumeRateLimit(`channel:event:${inboundId}`, RATE_RULES.channelEventOnce)).allowed;
}

// --- Диалог ---

async function ensureThread(system: SystemActor, accountId: string, ev: InboundEvent): Promise<Thread> {
  return withActor(system, async (tx) => {
    const [row] = await tx
      .insert(channelThreads)
      .values({ accountId, kind: ev.threadKind, externalId: ev.threadExternalId, lastInboundOn: sql`now()` })
      .onConflictDoUpdate({ target: [channelThreads.accountId, channelThreads.externalId], set: { lastInboundOn: sql`now()` } })
      .returning();
    if (!row) throw new Error('hdh: диалог не создан');
    // Отправитель снова пишет: канал снова доставляет в этот диалог (Telegram доставляет, только если бот не заблокирован).
    if (row.status === 'blocked') {
      await tx.update(channelThreads).set({ status: 'active', statusReason: null }).where(eq(channelThreads.threadId, row.threadId));
      return { ...row, status: 'active' as const, statusReason: null };
    }
    return row;
  });
}

async function setThreadUser(system: SystemActor, threadId: string, userId: string): Promise<void> {
  await withActor(system, (tx) => tx.update(channelThreads).set({ userId }).where(and(eq(channelThreads.threadId, threadId), eq(channelThreads.kind, 'private'))));
}

// --- Отметки и сообщения бота ---

async function enqueueNoticesTx(tx: Tx, ctx: Pick<Ctx, 'account' | 'thread'>, notices: ChannelNotice[], locale: Locale, ticketId?: string): Promise<void> {
  for (const notice of notices)
    await enqueueThreadTx(tx, {
      channel: CHANNEL_OF_KIND[ctx.account.kind],
      threadId: ctx.thread.threadId,
      template: 'channel_notice',
      payload: notice as unknown as Record<string, unknown>,
      locale,
      ...(ticketId ? { ticketId } : {}),
    });
}

const localeOf = (sender: { locale: Locale | null } | null): Locale => sender?.locale ?? 'ru';

async function finishRow(system: SystemActor, row: Row, result: InboundResult): Promise<InboundResult> {
  await withActor(system, (tx) =>
    tx
      .update(channelInbound)
      .set({ processedOn: sql`now()`, result })
      .where(and(eq(channelInbound.inboundId, row.inboundId), isNull(channelInbound.processedOn))),
  );
  return result;
}

/** Итог без обращения: отметка и сообщения бота одной транзакцией. Событие уже разобрано: ничего. */
async function finish(ctx: Ctx, result: InboundResult, notices: ChannelNotice[] = [], sender: { locale: Locale | null } | null = null, alsoDone: string[] = []): Promise<InboundResult> {
  const wrote = await withActor(ctx.system, async (tx) => {
    const locked = (await tx.select({ processedOn: channelInbound.processedOn }).from(channelInbound).where(eq(channelInbound.inboundId, ctx.row.inboundId)).limit(1).for('update'))[0];
    if (!locked || locked.processedOn) return false;
    await tx.update(channelInbound).set({ processedOn: sql`now()`, result, threadId: ctx.thread.threadId }).where(eq(channelInbound.inboundId, ctx.row.inboundId));
    if (alsoDone.length > 0)
      await tx
        .update(channelInbound)
        .set({ processedOn: sql`now()`, result: 'ignored', threadId: ctx.thread.threadId })
        .where(and(inArray(channelInbound.inboundId, alsoDone), isNull(channelInbound.processedOn)));
    await enqueueNoticesTx(tx, ctx, notices, localeOf(sender));
    return true;
  });
  if (wrote && notices.length > 0) await wakeOutbox();
  return result;
}

// --- Отметки доставки (CH-17) ---

async function applyDelivery(system: SystemActor, account: ChannelAccount, ev: InboundEvent): Promise<void> {
  const delivery = ev.delivery;
  if (!delivery) return;
  await withActor(system, async (tx) => {
    const ref = (
      await tx
        .select({ outboxId: channelMessageRefs.outboxId })
        .from(channelMessageRefs)
        .innerJoin(channelThreads, eq(channelThreads.threadId, channelMessageRefs.threadId))
        .where(
          and(
            eq(channelThreads.accountId, account.accountId),
            eq(channelThreads.externalId, ev.threadExternalId),
            eq(channelMessageRefs.externalMessageId, delivery.externalMessageId),
            eq(channelMessageRefs.direction, 'out'),
          ),
        )
        .limit(1)
    )[0];
    if (ref?.outboxId) await markThreadDeliveryTx(tx, ref.outboxId, delivery.status, delivery.reason);
  });
}

// --- Выбор обращения (CH-12, ТЗ 19.6 и 19.15) ---

type Route = { kind: 'ticket'; ticket: ChannelTicketBrief } | { kind: 'create' } | { kind: 'ask'; tickets: ChannelTicketBrief[] };

const isOpen = (t: ChannelTicketBrief) => t.status !== 'closed' && t.mergedIntoId === null;

/**
 * Обращение доступно отправителю: он автор, обращение открыто, и он всё ещё участник организации обращения
 * (как publisher у писем). Исключённый из организации не дописывает в её обращения через канал.
 */
async function ownOpen(tickets: ChannelTicketBrief[], userId: string): Promise<ChannelTicketBrief[]> {
  const mine = tickets.filter((t) => isOpen(t) && t.authorId === userId);
  const roles = new Map<string, boolean>();
  for (const orgId of new Set(mine.map((t) => t.orgId))) roles.set(orgId, (await replyRole(userId, orgId)) !== null);
  return mine.filter((t) => roles.get(t.orgId) === true);
}

/** Открытые обращения отправителя, которые ведутся в этом диалоге: новые изменения первыми. */
async function openTicketsOfThread(system: SystemActor, threadId: string, userId: string): Promise<ChannelTicketBrief[]> {
  const links = await withActor(system, (tx) =>
    tx
      .select({ ticketId: ticketChannelLinks.ticketId })
      .from(ticketChannelLinks)
      .where(and(eq(ticketChannelLinks.threadId, threadId), eq(ticketChannelLinks.isActive, true)))
      .orderBy(desc(ticketChannelLinks.createdOn))
      .limit(100),
  );
  const briefs = await ownOpen(await ticketBriefs(system, links.map((l) => l.ticketId)), userId);
  return briefs.sort((a, b) => b.modifiedOn.getTime() - a.modifiedOn.getTime());
}

export async function resolveTicket(system: SystemActor, thread: Thread, ev: InboundEvent, userId: string): Promise<Route | { kind: 'ignore' }> {
  // 1. Ответ на сообщение обращения этого диалога: в это обращение, если оно открыто. Иначе дальше по правилам.
  if (ev.replyToExternalId) {
    const ref = (
      await withActor(system, (tx) =>
        tx
          .select({ ticketId: channelMessageRefs.ticketId })
          .from(channelMessageRefs)
          .where(and(eq(channelMessageRefs.threadId, thread.threadId), eq(channelMessageRefs.externalMessageId, ev.replyToExternalId as string)))
          .limit(1),
      )
    )[0];
    const ticket = ref ? (await ownOpen(await ticketBriefs(system, [ref.ticketId]), userId))[0] : undefined;
    if (ticket) return { kind: 'ticket', ticket };
  }
  // 2. Группа: без явного действия ничего.
  if (thread.kind === 'group') return { kind: 'ignore' };
  const open = await openTicketsOfThread(system, thread.threadId, userId);
  const only = open[0];
  // 3. Одно открытое с активностью за сутки: в него. 3а и 5: вопрос кнопками. 4: новое обращение.
  if (open.length === 1 && only && Date.now() - only.modifiedOn.getTime() <= ACTIVE_WITHIN_MS) return { kind: 'ticket', ticket: only };
  if (open.length === 0) return { kind: 'create' };
  return { kind: 'ask', tickets: open.slice(0, ASK_TICKETS_MAX) };
}

// --- Файлы (CH-18) ---

type Files = { files: IntakeFile[]; tooLargeMb: number | null; rejected: boolean };

async function downloadFiles(ctx: Ctx): Promise<Files> {
  const file = ctx.ev.file;
  if (!file) return { files: [], tooLargeMb: null, rejected: false };
  const type = channelFileType(file.name, file.mime, 0);
  if (!type || CHANNEL_FILES_MAX < 1) return { files: [], tooLargeMb: null, rejected: true };
  const channelMax = ctx.adapter.capabilities.maxFileMb * 1024 * 1024;
  const limit = Math.min(channelMax, type.maxBytes);
  const tooLargeMb = Math.floor(limit / (1024 * 1024));
  if (file.size !== undefined && file.size > limit) return { files: [], tooLargeMb, rejected: false };
  const got = await ctx.adapter.fetchFile(ctx.account, file.externalFileId, limit);
  if (!got) return { files: [], tooLargeMb, rejected: false };
  return { files: [{ fileName: type.fileName, mime: type.mime, data: got.data }], tooLargeMb: null, rejected: false };
}

// --- Сообщение в обращение ---

/**
 * Сообщение, которое ждало выбора обращения кнопкой: его строка и событие. last: последнее сообщение группы, вместе
 * с ним закрывается строка нажатой кнопки.
 */
type Pending = { row: Row; ev: InboundEvent; buttonRowId: string; last: boolean };

function hooks(ctx: Ctx, sender: Sender, opts: { notices: (out: { number: number }) => ChannelNotice[]; pending: Pending | null }): ChannelIntakeHooks {
  const target = opts.pending?.row ?? ctx.row;
  const ev = opts.pending?.ev ?? ctx.ev;
  return {
    async claim(tx) {
      const locked = (await tx.select({ processedOn: channelInbound.processedOn, result: channelInbound.result }).from(channelInbound).where(eq(channelInbound.inboundId, target.inboundId)).limit(1).for('update'))[0];
      if (!locked || locked.processedOn) return false;
      return opts.pending ? locked.result === 'awaiting_choice' : locked.result === null;
    },
    async record(tx, out) {
      await tx.update(channelInbound).set({ processedOn: sql`now()`, result: 'message', threadId: ctx.thread.threadId, ticketId: out.ticketId }).where(eq(channelInbound.inboundId, target.inboundId));
      if (opts.pending?.last)
        await tx
          .update(channelInbound)
          .set({ processedOn: sql`now()`, result: 'button', threadId: ctx.thread.threadId, ticketId: out.ticketId })
          .where(and(eq(channelInbound.inboundId, opts.pending.buttonRowId), isNull(channelInbound.processedOn)));
      await tx
        .insert(ticketChannelLinks)
        .values({ ticketId: out.ticketId, threadId: ctx.thread.threadId, rootExternalMessageId: out.messageId === null ? (ev.externalMessageId ?? null) : null })
        .onConflictDoUpdate({ target: [ticketChannelLinks.ticketId, ticketChannelLinks.threadId], set: { isActive: true } });
      if (ev.externalMessageId)
        await tx
          .insert(channelMessageRefs)
          .values({ threadId: ctx.thread.threadId, ticketId: out.ticketId, messageId: out.messageId, externalMessageId: ev.externalMessageId, direction: 'in' })
          .onConflictDoNothing({ target: [channelMessageRefs.threadId, channelMessageRefs.externalMessageId] });
      await enqueueNoticesTx(tx, ctx, opts.notices(out), localeOf(sender), out.ticketId);
    },
  };
}

/** Сообщения диалога, которые ждут выбора обращения, по порядку прихода. */
async function pendingOfThread(system: SystemActor, threadId: string): Promise<Row[]> {
  return withActor(system, (tx) =>
    tx
      .select()
      .from(channelInbound)
      .where(and(eq(channelInbound.threadId, threadId), eq(channelInbound.result, 'awaiting_choice'), isNull(channelInbound.processedOn)))
      .orderBy(asc(channelInbound.receivedOn), asc(channelInbound.inboundId))
      .limit(50),
  );
}

type Outcome = { result: InboundResult; ticket: ChannelTicketBrief | null };

async function intoTicket(ctx: Ctx, sender: Sender, pending: Pending | null, forced: Route | null = null): Promise<InboundResult> {
  return (await intoTicketOutcome(ctx, sender, pending, forced)).result;
}

async function intoTicketOutcome(ctx: Ctx, sender: Sender, pending: Pending | null, forced: Route | null): Promise<Outcome> {
  const ev = pending?.ev ?? ctx.ev;
  const route = forced ?? (await resolveTicket(ctx.system, ctx.thread, ev, sender.userId));
  if (route.kind === 'ignore') return { result: await finish(ctx, 'ignored'), ticket: null };
  const got = await downloadFiles(pending ? { ...ctx, ev } : ctx);
  const body = cut((ev.text ?? '').trim(), MESSAGE_BODY_MAX) || got.files.map((f) => f.fileName).join(', ');
  const fileNotices = (number?: number): ChannelNotice[] =>
    got.tooLargeMb !== null ? [{ notice: 'file_too_large', mb: got.tooLargeMb, ...(number ? { number } : {}) }] : got.rejected ? [{ notice: 'file_rejected' }] : [];
  if (!body) {
    if (pending) {
      await closeRows(ctx, [pending.row.inboundId], 'ignored');
      return { result: 'ignored', ticket: null };
    }
    return { result: await finish(ctx, 'ignored', fileNotices(route.kind === 'ticket' ? route.ticket.number : undefined), sender), ticket: null };
  }

  if (route.kind === 'ask') {
    // Сообщение ждёт выбора кнопкой (19.6, правила 3а и 5). Если вопрос уже задан и не отвечен, сообщение присоединяется
    // к ожиданию без нового вопроса: кнопка разберёт все ждущие сообщения диалога по порядку.
    const waiting = await pendingOfThread(ctx.system, ctx.thread.threadId);
    const wrote = await withActor(ctx.system, async (tx) => {
      const locked = (await tx.select({ processedOn: channelInbound.processedOn, result: channelInbound.result }).from(channelInbound).where(eq(channelInbound.inboundId, ctx.row.inboundId)).limit(1).for('update'))[0];
      if (!locked || locked.processedOn || locked.result !== null) return false;
      await tx.update(channelInbound).set({ result: 'awaiting_choice', threadId: ctx.thread.threadId }).where(eq(channelInbound.inboundId, ctx.row.inboundId));
      if (waiting.length === 0)
        await enqueueNoticesTx(tx, ctx, [{ notice: 'ask', anchor: ctx.row.inboundId, tickets: route.tickets.map((t) => ({ number: t.number, title: t.title })) }], localeOf(sender));
      return true;
    });
    if (wrote) await wakeOutbox();
    return { result: 'awaiting_choice', ticket: null };
  }

  const source = SOURCE_OF_KIND[ctx.account.kind];
  if (route.kind === 'ticket') {
    const done = await appendChannelMessage(
      ctx.system,
      { ticketId: route.ticket.ticketId, orgId: route.ticket.orgId, authorId: sender.userId, body, source, files: got.files },
      hooks(ctx, sender, { notices: (out) => fileNotices(out.number), pending }),
    );
    return { result: done ? 'message' : 'duplicate', ticket: route.ticket };
  }

  // Новое обращение. Предел на отправителя, как у писем (C-T9), считается один раз на событие.
  const event = pending?.row ?? ctx.row;
  if ((await firstAttempt(`${event.inboundId}:ticket`)) && !(await consumeRateLimit(rateKey('channel:ticket', `${ctx.account.accountId}:${ev.sender.externalId}`), RATE_RULES.channelTicketPerSender)).allowed) {
    if (pending) {
      await closeRows(ctx, [pending.row.inboundId], 'rate_limited');
      return { result: 'rate_limited', ticket: null };
    }
    return { result: await finish(ctx, 'rate_limited', [], sender), ticket: null };
  }
  const guest = sender.state === 'guest';
  // Неопознанному номер не чаще раза в час на отправителя (FR-EM-07), как у писем.
  const ack = !guest || (await consumeRateLimit(rateKey('channel:ack', `${ctx.account.accountId}:${ev.sender.externalId}`), RATE_RULES.unidentifiedAckPerSender)).allowed;
  const title = cut(body.replace(/\s+/gu, ' ').trim(), TITLE_MAX) || body.slice(0, TITLE_MAX);
  const created = await newChannelTicket(
    ctx.system,
    { orgId: sender.orgId, authorId: sender.userId, sender: sender.state, locale: localeOf(sender), title, body, source, files: got.files },
    hooks(ctx, sender, {
      notices: (out) => [...(ack ? [guest ? { notice: 'created_guest' as const, number: out.number } : { notice: 'created' as const, number: out.number }] : []), ...fileNotices(out.number)],
      pending,
    }),
  );
  const ticket = created ? ((await ticketBriefs(ctx.system, [created.ticketId]))[0] ?? null) : null;
  return { result: created ? 'message' : 'duplicate', ticket };
}

/** Закрывает строки ожидания без сообщения (пустое, сверх предела): с итогом в строке, а не молча. */
async function closeRows(ctx: Ctx, ids: string[], result: InboundResult): Promise<void> {
  await withActor(ctx.system, (tx) =>
    tx
      .update(channelInbound)
      .set({ processedOn: sql`now()`, result, threadId: ctx.thread.threadId })
      .where(and(inArray(channelInbound.inboundId, ids), isNull(channelInbound.processedOn))),
  );
}

// --- Кнопка выбора обращения ---

/** Данные кнопки: "t:<номер|new>:<строка вопроса>". Строка вопроса связывает нажатие с ожиданием этого диалога. */
function choiceOf(data: string): { choice: string; anchor: string | null } | null {
  const match = new RegExp(`^${CHOICE_PREFIX}(new|[0-9]{1,9})(?::([0-9a-f-]{36}))?$`).exec(data);
  return match ? { choice: match[1] as string, anchor: match[2] ?? null } : null;
}

/**
 * Нажатие кнопки разбирает все ждущие сообщения диалога по порядку (проверка C0: раньше разбиралось только последнее,
 * остальные терялись). Первое идёт в выбранное обращение или создаёт новое, следующие дописываются в него же. Кнопка
 * чужого или уже отвеченного вопроса отвечает "выбор устарел", строка кнопки закрывается в любом случае.
 */
async function runChoice(ctx: Ctx, sender: Sender): Promise<InboundResult> {
  const parsed = choiceOf(ctx.ev.button?.data ?? '');
  if (!parsed) return finish(ctx, 'ignored');
  const waiting = await pendingOfThread(ctx.system, ctx.thread.threadId);
  if (waiting.length === 0 || (parsed.anchor !== null && !waiting.some((r) => r.inboundId === parsed.anchor))) return finish(ctx, 'button', [{ notice: 'choice_expired' }], sender);
  let route: Route;
  if (parsed.choice === 'new') route = { kind: 'create' };
  else {
    // Выбрать можно только своё открытое обращение этого диалога: те же правила, что у вопроса.
    const ticket = (await openTicketsOfThread(ctx.system, ctx.thread.threadId, sender.userId)).find((t) => t.number === Number(parsed.choice));
    if (!ticket) return finish(ctx, 'button', [{ notice: 'choice_expired' }], sender);
    route = { kind: 'ticket', ticket };
  }
  for (const [index, row] of waiting.entries()) {
    const ev = ctx.adapter.parse(row.raw)[0];
    if (!ev) {
      await closeRows(ctx, [row.inboundId], 'ignored');
      continue;
    }
    const outcome = await intoTicketOutcome(ctx, sender, { row, ev, buttonRowId: ctx.row.inboundId, last: index === waiting.length - 1 }, route);
    // Новое обращение создано первым сообщением: следующие ждущие дописываются в него.
    if (outcome.ticket && route.kind === 'create') route = { kind: 'ticket', ticket: outcome.ticket };
  }
  // Строка кнопки закрывается, даже если последнее сообщение уже разобрал другой процесс.
  await closeRows(ctx, [ctx.row.inboundId], 'button');
  return 'button';
}

/**
 * Ожидания без ответа дольше суток (клиент не нажал кнопку): сообщения диалога становятся новым обращением, а не
 * пропадают через 30 дней вместе с сырыми событиями. Ночная задача.
 */
export async function resolveStalePending(system: SystemActor, now: Date): Promise<number> {
  const before = new Date(now.getTime() - ACTIVE_WITHIN_MS);
  const threads = await withActor(system, (tx) =>
    tx
      .selectDistinct({ threadId: channelInbound.threadId })
      .from(channelInbound)
      .where(and(eq(channelInbound.result, 'awaiting_choice'), isNull(channelInbound.processedOn), lt(channelInbound.receivedOn, before)))
      .limit(100),
  );
  let resolved = 0;
  for (const { threadId } of threads) {
    if (!threadId) continue;
    const waiting = await pendingOfThread(system, threadId);
    const first = waiting[0];
    if (!first) continue;
    const account = await accountById(system, first.accountId);
    const adapter = account && isMessaging(account.kind) ? adapterFor(account.kind) : null;
    const thread = (await withActor(system, (tx) => tx.select().from(channelThreads).where(eq(channelThreads.threadId, threadId)).limit(1)))[0];
    const ev = adapter?.parse(first.raw)[0];
    if (!account || !adapter || !thread || !ev || !isMessaging(account.kind)) continue;
    const ctx: Ctx = { system, row: first, account: { ...account, kind: account.kind }, adapter, ev, thread };
    const found = await resolveChannelSender({ kind: IDENTITY_OF_KIND[account.kind], externalId: ev.sender.externalId });
    if (found.state === 'none') {
      await closeRows(ctx, waiting.map((r) => r.inboundId), 'ignored');
      continue;
    }
    let route: Route = { kind: 'create' };
    for (const [index, row] of waiting.entries()) {
      const rowEv = adapter.parse(row.raw)[0];
      if (!rowEv) continue;
      const outcome = await intoTicketOutcome(ctx, found, { row, ev: rowEv, buttonRowId: row.inboundId, last: index === waiting.length - 1 }, route);
      if (outcome.ticket && route.kind === 'create') route = { kind: 'ticket', ticket: outcome.ticket };
      resolved += 1;
    }
  }
  return resolved;
}

// --- Точные команды без модели (19.10; C-I3, C-I4) ---

function numberOf(arg: string | undefined): number | null {
  const match = /^(?:SUP-?)?([0-9]{1,9})$/i.exec((arg ?? '').trim());
  return match ? Number(match[1]) : null;
}

async function runCommand(ctx: Ctx, sender: Sender): Promise<InboundResult> {
  const name = ctx.ev.command?.name ?? '';
  if (!(COMMANDS as readonly string[]).includes(name)) return finish(ctx, 'ignored');
  const role = await replyRole(sender.userId, sender.orgId);
  if (!role) return finish(ctx, 'command', [{ notice: 'no_access' }], sender);
  // Команда выполняется от имени отправителя: политика базы и условие автора вместе. Опознанный по номеру и гость
  // видят только свои обращения (C-I3); чужой номер отвечает так же, как несуществующий (C-I4).
  const client: ClientActor = { type: 'client', userId: sender.userId, orgId: sender.orgId, orgRole: role };
  if (name === 'my') {
    const own = await ownTicketBriefs(client, { limit: 10 });
    return finish(ctx, 'command', [{ notice: 'my', tickets: own.map((t) => ({ number: t.number, title: t.title, status: t.status })) }], sender);
  }
  const number = numberOf(ctx.ev.command?.arg);
  const found = number === null ? undefined : (await ownTicketBriefs(client, { number, limit: 1 }))[0];
  return finish(ctx, 'command', [found ? { notice: 'status', number: found.number, title: found.title, status: found.status } : { notice: 'not_found' }], sender);
}

// --- Очистка (C-T7) ---

export async function cleanupInbound(system: SystemActor, now: Date): Promise<number> {
  const before = new Date(now.getTime() - INBOUND_KEEP_DAYS * 86_400_000);
  const rows = await withActor(system, (tx) => tx.delete(channelInbound).where(lt(channelInbound.receivedOn, before)).returning({ inboundId: channelInbound.inboundId }));
  return rows.length;
}

/** Адрес портала для ссылок бота (отправка). */
export const hubUrl = () => getEnv().HUB_URL;
