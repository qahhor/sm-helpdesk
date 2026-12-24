import 'server-only';
import { createTranslator } from 'next-intl';
import { and, desc, eq, isNotNull, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import type { AiChannelAnswer, ReplyChannels, ThreadOutboxRow, ThreadSender, ThreadSendOutcome } from '@/modules/hdc/api';
import { readPublishedSolution } from '@/modules/hdk/api/articles';
import { localeChain } from '@/modules/hdk/api/suggest';
import { isListedType } from '@/modules/hdk/pref';
import { whatsappConsentTx } from '@/modules/hdn/api/notifications';
import { enqueueThreadTx, threadNoticeSinceTx } from '@/modules/hdn/api/outbox';
import { canDeliverAiAnswer } from '@/modules/hdt/api/ai';
import { messageForChannel, replyFilesForChannel, ticketBriefs } from '@/modules/hdt/api/channel-intake';
import { channelOwnerInTx, whatsappAccountInTx } from '@/modules/hdu/api/channel-senders';
import { staffContextOfTelegram } from '@/modules/hdu/api/forward';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { usesEnvBot } from './telegram-bots';
import { markTelegramBlocked, replyRole } from '@/modules/hdu/api/recipients';
import type { OutboundFile, OutboundMessage } from '../adapter';
import { adapterFor } from '../adapters';
import { type ChannelNotice, type NoticeText, noticeText } from '../notice-text';
import { AI_PREFIX, CHANNEL_OF_KIND, IDENTITY_OF_KIND, MESSAGING_KINDS, WA_ANSWER_TEMPLATE, type MessagingKind, type OutboxChannel, type UnavailableReason } from '../pref';
import { channelAccounts, channelMessageRefs, channelThreads, ticketChannelLinks, waTemplates } from '../schema';
import { groupChangeAuditTx } from './groups';
import { spendLimitReached } from './usage';
import { channelMessages } from '../messages';

// Модуль hdh, слой core: исходящие в канал (ТЗ 19.6 "куда уходит ответ"; CH-11, CH-17; план C0, решения 12, 13, 15).
// Ответ сотрудника всегда сохранён в портале; в канал уходит, только если сотрудник выбрал доступный канал. Строка
// очереди ставится в транзакции ответа (enqueueReplyTx), отправляет её фоновый процесс через адаптер (threadSender).
// Внешний идентификатор отправленного сообщения записывается ссылкой: по нему приходят отметки доставки и ответы.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.send' };
const isMessaging = (kind: string): kind is MessagingKind => (MESSAGING_KINDS as readonly string[]).includes(kind);

// --- Суточное окно WhatsApp (веха C5; 19.8, SC5) ---

/** Один шаблон "есть ответ" на диалог и обращение: две отправки одновременно не ставят второй (проверка C5). */
const lockAnswerNoticeTx = (tx: Tx, threadId: string, ticketId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`hdh.wa_answer:${threadId}:${ticketId}`}, 0))`);

/**
 * Шаблон "есть ответ" к ответу, который ждёт окна: один на обращение, пока клиент снова не написал (иначе каждый
 * ответ сотрудника вне окна стоил бы отдельного платного шаблона). Обращение не ведётся в этом диалоге (сотрудник
 * выбрал личный диалог автора): шаблон только с согласия клиента на WhatsApp (CH-35), как у уведомления из портала.
 */
export async function askForWindow(row: { ticketId: string | null; messageId: string | null; locale: string | null }, thread: { threadId: string; lastInboundOn: Date | null; userId: string | null }): Promise<void> {
  if (!row.ticketId || !row.messageId) return;
  const ticketId = row.ticketId;
  const reply = await messageForChannel(SYSTEM, row.messageId, ticketId);
  if (!reply) return;
  const number = reply.number;
  await withActor(SYSTEM, async (tx) => {
    await lockAnswerNoticeTx(tx, thread.threadId, ticketId);
    if (await threadNoticeSinceTx(tx, { threadId: thread.threadId, ticketId, notice: 'wa_has_answer', since: thread.lastInboundOn })) return;
    const linked = await tx
      .select({ linkId: ticketChannelLinks.linkId })
      .from(ticketChannelLinks)
      .where(and(eq(ticketChannelLinks.ticketId, ticketId), eq(ticketChannelLinks.threadId, thread.threadId), eq(ticketChannelLinks.isActive, true)))
      .limit(1);
    if (linked.length === 0 && !(thread.userId && (await whatsappConsentTx(tx, thread.userId)))) return;
    const payload: ChannelNotice = { notice: 'wa_has_answer', number };
    await enqueueThreadTx(tx, { channel: 'whatsapp', threadId: thread.threadId, template: 'channel_notice', payload: payload as unknown as Record<string, unknown>, ticketId, locale: row.locale === 'uz' || row.locale === 'en' ? row.locale : 'ru' });
  });
}

/** Язык утверждённого шаблона "есть ответ": язык клиента, иначе русский. Не утверждён ни на одном: null. */
async function approvedTemplateLanguage(accountId: string, locale: string): Promise<string | null> {
  const rows = await withActor(SYSTEM, (tx) =>
    tx
      .select({ locale: waTemplates.locale })
      .from(waTemplates)
      .where(and(eq(waTemplates.accountId, accountId), eq(waTemplates.name, WA_ANSWER_TEMPLATE), eq(waTemplates.status, 'APPROVED'))),
  );
  const languages = rows.map((r) => r.locale);
  return languages.find((l) => l === locale || l.startsWith(`${locale}_`)) ?? languages.find((l) => l === 'ru' || l.startsWith('ru_')) ?? null;
}

// --- Выбор канала в поле ответа (19.14) ---

export type ReplyChannelOption = {
  threadId: string;
  /** Название группы проекта (веха C2): в поле ответа группа подписана иначе, чем личный диалог. */
  groupTitle?: string;
  channel: OutboxChannel;
  accountName: string;
  available: boolean;
  reason: UnavailableReason | null;
  /** WhatsApp (веха C5, CH-32): минут до закрытия суточного окна; null - окно закрыто. Нет поля: у канала окна нет. */
  windowLeftMinutes?: number | null;
};

export type ReplyChannelChoice = { options: ReplyChannelOption[]; defaultThreadId: string | null };

const reasonOf = (accountStatus: string, threadStatus: string): UnavailableReason | null =>
  accountStatus !== 'active' ? 'account_disabled' : threadStatus === 'blocked' ? 'thread_blocked' : threadStatus === 'closed' ? 'thread_closed' : null;

/**
 * Личный диалог годится для ответа по обращению, только пока аккаунт мессенджера принадлежит автору (проверка
 * 07.12.2026): отвязка и смена владельца удаляют строку привязки, а у диалога остаются user_id и связи с обращениями.
 * Диалог, не связанный с обращением, нужен с полной привязкой: опознанный только по номеру (phone_match) получает
 * ответы лишь по обращениям, созданным в этом диалоге. Обращение гостя в "Неопознанных" ведётся в своём диалоге как
 * раньше: гость и есть аккаунт канала.
 */
async function privateThreadOfAuthorTx(tx: Tx, thread: { kind: MessagingKind; externalId: string }, input: { authorId: string; orgId?: string | undefined }, linked: boolean): Promise<boolean> {
  if (linked && input.orgId === SERVICE_ORG_ID) return true;
  const owner = await channelOwnerInTx(tx, IDENTITY_OF_KIND[thread.kind], thread.externalId);
  return owner !== null && owner.userId === input.authorId && (linked || owner.verified === 'linked');
}

/**
 * Та же проверка перед отправкой строки очереди (проверка 08.12.2026): ответ поставлен, пока мессенджер был привязан,
 * а до отправки клиент его отвязал или аккаунт перешёл к другому человеку. Такой ответ в личный диалог не уходит.
 */
async function privateThreadStillFits(ticketId: string, thread: { threadId: string; externalId: string }, kind: MessagingKind): Promise<boolean> {
  const ticket = (await ticketBriefs(SYSTEM, [ticketId]))[0];
  if (!ticket) return false;
  return withActor(SYSTEM, async (tx) => {
    const linked = (await tx.select({ linkId: ticketChannelLinks.linkId }).from(ticketChannelLinks).where(and(eq(ticketChannelLinks.ticketId, ticketId), eq(ticketChannelLinks.threadId, thread.threadId), eq(ticketChannelLinks.isActive, true))).limit(1)).length > 0;
    return privateThreadOfAuthorTx(tx, { kind, externalId: thread.externalId }, { authorId: ticket.authorId, orgId: ticket.orgId }, linked);
  });
}

/**
 * Каналы для ответа: диалоги, связанные с обращением, и личные диалоги автора (план C0, решение 15). По умолчанию
 * канал последнего сообщения клиента, если оно пришло из канала и канал доступен; иначе "только портал".
 */
export async function replyChannelChoice(actor: StaffActor, input: { ticketId: string; authorId: string; lastClientFromChannel: boolean; visibility?: 'org' | 'private'; orgId?: string }): Promise<ReplyChannelChoice> {
  const found = await withActor(actor, async (tx) => {
    // Связь уникальна для пары обращение и диалог (hdh_ticket_links_u1). Сначала ограничиваем
    // связи обращения, затем вместе с личными диалогами автора читаем до 20 вариантов.
    const linked = tx.select({ threadId: ticketChannelLinks.threadId }).from(ticketChannelLinks)
      .where(and(eq(ticketChannelLinks.ticketId, input.ticketId), eq(ticketChannelLinks.isActive, true)))
      .limit(50).as('linked');
    const all = await tx
      .select({ linked: isNotNull(linked.threadId).mapWith(Boolean), threadId: channelThreads.threadId, externalId: channelThreads.externalId, threadStatus: channelThreads.status, threadKind: channelThreads.kind, threadOrgId: channelThreads.orgId, settings: channelThreads.settings, lastInboundOn: channelThreads.lastInboundOn, kind: channelAccounts.kind, accountId: channelAccounts.accountId, accountName: channelAccounts.name, accountStatus: channelAccounts.status })
      .from(channelThreads)
      .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
      .leftJoin(linked, eq(linked.threadId, channelThreads.threadId))
      .where(
        or(
          isNotNull(linked.threadId),
          and(eq(channelThreads.kind, 'private'), eq(channelThreads.userId, input.authorId)),
        ),
      )
      .limit(20);
    // Личный диалог, который больше не принадлежит автору, в поле ответа не предлагается.
    const rows: typeof all = [];
    for (const row of all) {
      if (row.threadKind === 'private' && isMessaging(row.kind) && !(await privateThreadOfAuthorTx(tx, { kind: row.kind, externalId: row.externalId }, input, row.linked))) continue;
      rows.push(row);
    }
    const last = input.lastClientFromChannel
      ? (
          await tx
            .select({ threadId: channelMessageRefs.threadId })
            .from(channelMessageRefs)
            .where(and(eq(channelMessageRefs.ticketId, input.ticketId), eq(channelMessageRefs.direction, 'in')))
            .orderBy(desc(channelMessageRefs.createdOn))
            .limit(1)
        )[0]
      : undefined;
    return { rows, lastThreadId: last?.threadId ?? null };
  });
  const { rows, lastThreadId } = found;
  // Предел расходов WhatsApp (веха C5, CH-34): канал недоступен с причиной, ответ уйдёт письмом. Считается после
  // транзакции сотрудника: своя транзакция системы внутри чужой не открывается.
  const waAccount = rows.find((row) => row.kind === 'whatsapp_number')?.accountId;
  const spendStop = waAccount ? await spendLimitReached(SYSTEM, waAccount, new Date()) : false;
  const options = rows.flatMap((row): ReplyChannelOption[] => {
    if (!isMessaging(row.kind)) return [];
    // Группа, перепривязанная к другой организации, в поле ответа не предлагается (проверка C2).
    if (row.threadKind === 'group' && (!input.orgId || row.threadOrgId !== input.orgId)) return [];
    // Личное обращение в группу проекта не пишется (C-T6).
    const reason =
      reasonOf(row.accountStatus, row.threadStatus) ?? (row.threadKind === 'group' && input.visibility !== 'org' ? 'ticket_private' : null) ?? (row.kind === 'whatsapp_number' && spendStop ? 'spend_limit' : null);
    const windowHours = isMessaging(row.kind) ? adapterFor(row.kind)?.capabilities.replyWindowHours : undefined;
    const closes = windowHours && row.lastInboundOn ? new Date(row.lastInboundOn.getTime() + windowHours * 3_600_000) : null;
    const left = closes ? Math.floor((closes.getTime() - Date.now()) / 60_000) : 0;
    const window = windowHours ? { windowLeftMinutes: left > 0 ? left : null } : {};
    const groupTitle = row.threadKind === 'group' ? (typeof row.settings.title === 'string' ? row.settings.title : '') : null;
    return [{ threadId: row.threadId, channel: CHANNEL_OF_KIND[row.kind], accountName: row.accountName, available: reason === null, reason, ...window, ...(groupTitle !== null ? { groupTitle } : {}) }];
  });
  const defaultThreadId = lastThreadId ? (options.find((o) => o.threadId === lastThreadId && o.available)?.threadId ?? null) : null;
  return { options, defaultThreadId };
}

/** Ответ сотрудника в канал: в транзакции ответа под актором сотрудника. Канал недоступен или чужой: null. */
export const replyChannelsImpl: ReplyChannels & {
  enqueueReplyTx(tx: Tx, input: Parameters<ReplyChannels['enqueueReplyTx']>[1] & { answer?: AiChannelAnswer & { group?: boolean } }): Promise<{ outboxId: string } | null>;
} = {
  async enqueueReplyTx(tx: Tx, input) {
    const row = (
      await tx
        .select({ threadId: channelThreads.threadId, externalId: channelThreads.externalId, kind: channelAccounts.kind, accountStatus: channelAccounts.status, threadStatus: channelThreads.status, threadKind: channelThreads.kind, userId: channelThreads.userId, threadOrgId: channelThreads.orgId })
        .from(channelThreads)
        .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
        .where(eq(channelThreads.threadId, input.threadId))
        .limit(1)
    )[0];
    if (!row || !isMessaging(row.kind) || reasonOf(row.accountStatus, row.threadStatus) !== null) return null;
    // Канал этого обращения: диалог связан с ним или это личный диалог автора. Чужой диалог не выбирается.
    const linked = (await tx.select({ linkId: ticketChannelLinks.linkId }).from(ticketChannelLinks).where(and(eq(ticketChannelLinks.ticketId, input.ticketId), eq(ticketChannelLinks.threadId, input.threadId), eq(ticketChannelLinks.isActive, true))).limit(1)).length > 0;
    if (!linked && !(row.threadKind === 'private' && row.userId === input.authorId)) return null;
    // Личный диалог: аккаунт мессенджера по-прежнему у автора (не отвязан, не перешёл к другому, не только по номеру).
    if (row.threadKind === 'private' && !(await privateThreadOfAuthorTx(tx, { kind: row.kind, externalId: row.externalId }, input, linked))) return null;
    // Группа проекта (C-I7, C-T6): только обращение, созданное в ней, и только с видимостью "организация".
    // Группа перепривязана к другой организации: обращение прежней туда не пишет (проверка C2).
    if (row.threadKind === 'group' && (!linked || input.visibility !== 'org' || !input.orgId || row.threadOrgId !== input.orgId)) return null;
    const outboxId = await enqueueThreadTx(tx, {
      channel: CHANNEL_OF_KIND[row.kind],
      threadId: row.threadId,
      template: 'channel_reply',
      payload: 'answer' in input && input.answer ? { ai: input.answer } : {},
      ticketId: input.ticketId,
      messageId: input.messageId,
      locale: input.locale,
    });
    return { outboxId };
  },
  /**
   * Шаблон "есть ответ" в WhatsApp по согласию (веха C5, CH-35; ответ владельца 0270, п. 3): в личный диалог WhatsApp
   * автора, если обращение не ведётся в этом диалоге (тогда ответ идёт туда сам), один раз до нового сообщения клиента.
   * Диалог создаёт разбор входящих: и привязка кодом, и сверка номера начинаются с сообщения клиента.
   * Диалог берётся по номеру действующей привязки, а не по user_id диалога: у диалога прежнего номера после
   * перепривязки остаётся прежний user_id (проверка 07.12.2026).
   */
  async enqueueAnswerNoticeTx(tx: Tx, input) {
    const waId = await whatsappAccountInTx(tx, input.userId);
    if (!waId) return null;
    const row = (
      await tx
        .select({ threadId: channelThreads.threadId, lastInboundOn: channelThreads.lastInboundOn, accountStatus: channelAccounts.status, threadStatus: channelThreads.status })
        .from(channelThreads)
        .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
        .where(and(eq(channelAccounts.kind, 'whatsapp_number'), eq(channelThreads.kind, 'private'), eq(channelThreads.externalId, waId)))
        .orderBy(desc(channelThreads.lastInboundOn))
        .limit(1)
    )[0];
    if (!row || reasonOf(row.accountStatus, row.threadStatus) !== null) return null;
    const linked = await tx
      .select({ linkId: ticketChannelLinks.linkId })
      .from(ticketChannelLinks)
      .where(and(eq(ticketChannelLinks.ticketId, input.ticketId), eq(ticketChannelLinks.threadId, row.threadId), eq(ticketChannelLinks.isActive, true)))
      .limit(1);
    if (linked.length > 0) return null;
    await lockAnswerNoticeTx(tx, row.threadId, input.ticketId);
    if (await threadNoticeSinceTx(tx, { threadId: row.threadId, ticketId: input.ticketId, notice: 'wa_has_answer', since: row.lastInboundOn })) return null;
    const payload: ChannelNotice = { notice: 'wa_has_answer', number: input.number };
    const outboxId = await enqueueThreadTx(tx, { channel: 'whatsapp', threadId: row.threadId, template: 'channel_notice', payload: payload as unknown as Record<string, unknown>, ticketId: input.ticketId, locale: input.locale });
    return { outboxId };
  },
  async enqueueAiReplyTx(tx: Tx, input) {
    // Канал последнего сообщения клиента в этом обращении (как выбор по умолчанию в поле ответа, 19.14).
    const last = (
      await tx
        .select({ threadId: channelMessageRefs.threadId })
        .from(channelMessageRefs)
        .where(and(eq(channelMessageRefs.ticketId, input.ticketId), eq(channelMessageRefs.direction, 'in')))
        .orderBy(desc(channelMessageRefs.createdOn))
        .limit(1)
    )[0];
    if (!last) return null;
    // Группа проекта (веха C2, 19.7.7): AI-помощник отвечает в цепочке один раз, без кнопок; второй ответ остаётся в портале.
    const group = (
      await tx
        .select({ linkId: ticketChannelLinks.linkId, aiPostedOn: ticketChannelLinks.aiPostedOn })
        .from(ticketChannelLinks)
        .innerJoin(channelThreads, eq(channelThreads.threadId, ticketChannelLinks.threadId))
        .where(and(eq(ticketChannelLinks.ticketId, input.ticketId), eq(ticketChannelLinks.threadId, last.threadId), eq(ticketChannelLinks.isActive, true), eq(channelThreads.kind, 'group')))
        .limit(1)
    )[0];
    if (group) {
      // Уточняющий вопрос в группу не уходит (кнопки нажал бы любой участник) и единственный ответ в группе не тратит.
      if (input.answer.clarify || group.aiPostedOn || input.visibility !== 'org') return null;
      const queued = await replyChannelsImpl.enqueueReplyTx(tx, { ticketId: input.ticketId, authorId: input.authorId, messageId: input.messageId, threadId: last.threadId, locale: input.locale, visibility: 'org', ...(input.orgId ? { orgId: input.orgId } : {}), answer: { ...input.answer, group: true } });
      if (queued) await tx.update(ticketChannelLinks).set({ aiPostedOn: sql`now()` }).where(eq(ticketChannelLinks.linkId, group.linkId));
      return queued;
    }
    // Ответ уходит сам, без выбора сотрудника: диалог должен по-прежнему принадлежать автору (аккаунт не отвязан и
    // не передан другому человеку; проверка C1, В6).
    const thread = (
      await tx
        .select({ externalId: channelThreads.externalId, kind: channelThreads.kind, accountKind: channelAccounts.kind })
        .from(channelThreads)
        .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
        .where(eq(channelThreads.threadId, last.threadId))
        .limit(1)
    )[0];
    if (!thread || thread.kind !== 'private' || !isMessaging(thread.accountKind)) return null;
    const owner = await channelOwnerInTx(tx, IDENTITY_OF_KIND[thread.accountKind], thread.externalId);
    if (!owner || owner.userId !== input.authorId || owner.verified === 'none') return null;
    return replyChannelsImpl.enqueueReplyTx(tx, { ticketId: input.ticketId, authorId: input.authorId, messageId: input.messageId, threadId: last.threadId, locale: input.locale, answer: input.answer });
  },
  async enqueueGroupStatusTx(tx: Tx, input) {
    if (input.visibility !== 'org') return;
    const groups = await tx
      .select({ threadId: channelThreads.threadId, kind: channelAccounts.kind, root: ticketChannelLinks.rootExternalMessageId, settings: channelThreads.settings })
      .from(ticketChannelLinks)
      .innerJoin(channelThreads, eq(channelThreads.threadId, ticketChannelLinks.threadId))
      .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
      .where(and(eq(ticketChannelLinks.ticketId, input.ticketId), eq(ticketChannelLinks.isActive, true), eq(channelThreads.kind, 'group'), eq(channelThreads.status, 'active'), eq(channelThreads.orgId, input.orgId)))
      .limit(5);
    for (const g of groups) {
      if (!isMessaging(g.kind)) continue;
      const lang = (g.settings as { lang?: unknown }).lang;
      await enqueueThreadTx(tx, {
        channel: CHANNEL_OF_KIND[g.kind],
        threadId: g.threadId,
        template: 'channel_notice',
        payload: { notice: 'group_status', number: input.number, status: input.status, orgId: input.orgId, ...(g.root ? { replyTo: g.root } : {}) },
        ticketId: input.ticketId,
        locale: lang === 'uz' || lang === 'en' ? lang : 'ru',
      });
    }
  },
};

// --- Отправка (фоновый процесс) ---

/**
 * Сообщение канала, на которое бот отвечает: явно заданное в строке (сообщение бота в группе) или, для ответа по
 * обращению в группе, исходное сообщение обращения (цепочка, ТЗ 19.7.5).
 */
async function replyTargetOf(row: ThreadOutboxRow, thread: { threadId: string; kind: string }): Promise<string | null> {
  const explicit = (row.payload as { replyTo?: unknown }).replyTo;
  if (typeof explicit === 'string' && explicit) return explicit;
  if (thread.kind !== 'group' || !row.ticketId) return null;
  const link = (
    await withActor(SYSTEM, (tx) =>
      tx
        .select({ root: ticketChannelLinks.rootExternalMessageId })
        .from(ticketChannelLinks)
        .where(and(eq(ticketChannelLinks.ticketId, row.ticketId as string), eq(ticketChannelLinks.threadId, thread.threadId)))
        .limit(1),
    )
  )[0];
  return link?.root ?? null;
}

/** Кнопки пересылки, подтверждения с номером обращения и подсказки доступны только исходному адресату. У старых строк его нет. */
async function noticeForDelivery(notice: ChannelNotice, thread: { kind: string; externalId: string; userId: string | null }, kind: string, locale: NonNullable<ThreadOutboxRow['locale']>): Promise<ChannelNotice | null> {
  switch (notice.notice) {
    case 'forward_choose':
    case 'forward_search':
    case 'forward_nothing':
    case 'forward_created':
    case 'forward_created_guest':
    case 'suggest':
      break;
    default:
      return notice;
  }
  if (thread.kind !== 'private' || kind !== 'telegram_bot' || !notice.recipient) return null;
  if (notice.notice !== 'suggest') {
    const staff = await staffContextOfTelegram(thread.externalId);
    return staff && staff.actor.userId === notice.recipient.userId && staff.actor.staffRole === notice.recipient.role ? notice : null;
  }
  const { userId, orgId, role, verified } = notice.recipient;
  if (thread.userId !== userId) return null;
  const owner = await withActor(SYSTEM, (tx) => channelOwnerInTx(tx, 'telegram', thread.externalId));
  if (!owner || owner.userId !== userId || owner.verified === 'none' || owner.verified !== verified) return null;
  const orgRole = await replyRole(userId, orgId);
  if (!orgRole || orgRole !== role) return null;
  for (const language of localeChain(locale)) {
    const current = await readPublishedSolution({ actor: { type: 'client', userId, orgId, orgRole } }, { number: notice.number, locale: language });
    if (current && isListedType(current.type) && current.title === notice.title) return notice;
  }
  // Адресат подтверждён, но решение изменилось. Продолжаем создание обращения без старой подсказки.
  return { notice: 'impact', anchor: notice.anchor };
}

function aiAnswerOf(payload: Record<string, unknown>): AiChannelAnswer | null {
  const ai = payload.ai as Partial<AiChannelAnswer> | undefined;
  if (!ai || typeof ai.solutionTitle !== 'string' || !Array.isArray(ai.lines) || typeof ai.articleNumber !== 'number') return null;
  const clarify = Array.isArray(ai.clarify) ? ai.clarify.filter((title): title is string => typeof title === 'string').slice(0, 2) : [];
  return {
    solutionTitle: ai.solutionTitle,
    lines: ai.lines.filter((l): l is string => typeof l === 'string'),
    articleNumber: ai.articleNumber,
    linked: ai.linked !== false,
    ...(clarify.length === 2 ? { clarify } : {}),
  };
}

/**
 * Уточняющий вопрос Теза (веха C4, CH-44; 19.10 "один вопрос с кнопками-вариантами"): вступление и по кнопке на
 * вариант, каждая в своей строке (заголовки длинные), "Нужен сотрудник" последней строкой. Данные кнопки:
 * "a:p<номер варианта>:<сообщение>"; выбор разбирает та же функция, что кнопки портала.
 */
function aiClarifyMessage(t: (key: 'aiClarify' | 'buttonNeedStaff') => string, titles: string[], messageId: string): { text: string; buttons: { text: string; data: string; row: number }[] } {
  const short = (title: string) => {
    const plain = title.replace(/\s+/gu, ' ').trim();
    return Array.from(plain).length > 60 ? `${Array.from(plain).slice(0, 59).join('')}…` : plain;
  };
  return {
    text: [t('aiClarify'), ...titles.map((title, i) => `${i + 1}. ${title.replace(/\s+/gu, ' ').trim().slice(0, 200)}`)].join('\n'),
    buttons: [...titles.map((title, i) => ({ text: short(title), data: `${AI_PREFIX}p${i}:${messageId}`, row: i })), { text: t('buttonNeedStaff'), data: `${AI_PREFIX}s:${messageId}`, row: titles.length }],
  };
}

/** Текст ответа решением: вступление с заголовком и шаги решения. Telegram принимает до 4096 знаков. */
function aiAnswerText(t: (key: 'aiAnswer', values: { title: string }) => string, answer: AiChannelAnswer): string {
  const head = t('aiAnswer', { title: answer.solutionTitle.replace(/\s+/gu, ' ').trim().slice(0, 200) });
  const steps = answer.lines.join('\n').trim();
  const text = steps ? `${head}\n\n${steps}` : head;
  return Array.from(text).length > 3500 ? `${Array.from(text).slice(0, 3499).join('')}…` : text;
}

/** Кнопки ответа AI-помощника: "a:<h|n|s>:<сообщение>", не длиннее 64 байт (Telegram). */
function aiButtons(t: (key: 'buttonHelped' | 'buttonNotHelped' | 'buttonNeedStaff') => string, messageId: string): { text: string; data: string; row: number }[] {
  // "Помогло" и "Не помогло" в одну строку, "Нужен сотрудник" отдельно (макет 19.14; долг C1, решение 0262).
  return [
    { text: t('buttonHelped'), data: `${AI_PREFIX}h:${messageId}`, row: 0 },
    { text: t('buttonNotHelped'), data: `${AI_PREFIX}n:${messageId}`, row: 0 },
    { text: t('buttonNeedStaff'), data: `${AI_PREFIX}s:${messageId}`, row: 1 },
  ];
}

function buttonsAsText(text: string, buttons: { text: string }[] | undefined): string {
  return buttons && buttons.length > 0 ? `${text}\n\n${buttons.map((b, i) => `${i + 1}. ${b.text}`).join('\n')}` : text;
}

export const threadSenderImpl: ThreadSender = {
  async send(row: ThreadOutboxRow): Promise<ThreadSendOutcome> {
    const found = (
      await withActor(SYSTEM, (tx) =>
        tx
          .select({ thread: channelThreads, account: { accountId: channelAccounts.accountId, kind: channelAccounts.kind, name: channelAccounts.name, config: channelAccounts.config, secretRef: channelAccounts.secretRef, status: channelAccounts.status } })
          .from(channelThreads)
          .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
          .where(eq(channelThreads.threadId, row.threadId))
          .limit(1),
      )
    )[0];
    if (!found || !isMessaging(found.account.kind)) return { kind: 'skipped' };
    const { thread, account } = found;
    const adapter = adapterFor(account.kind);
    if (!adapter) return { kind: 'skipped' };
    const notice = row.template === 'channel_notice' ? (row.payload as unknown as ChannelNotice) : null;
    // Выключенный канал отвечает только ссылкой на портал (CH-20); ответы сотрудника в него не уходят.
    if (account.status !== 'active' && notice?.notice !== 'disabled') return { kind: 'blocked', reason: 'account_disabled' };
    if (thread.status !== 'active') return { kind: 'blocked', reason: `thread_${thread.status}` };
    // Ответ по обращению в личный диалог: диалог по-прежнему годится для этого обращения (мессенджер не отвязан и
    // не перешёл к другому человеку после постановки в очередь). Нет: строка пропускается, ответ есть в портале и
    // уйдёт запасным письмом очереди. Проверка стоит до окна WhatsApp: шаблон "есть ответ" чужому тоже не уходит.
    // Обращения гостя служебной организации и группы проверка не затрагивает.
    if (row.template === 'channel_reply' && thread.kind === 'private' && isMessaging(account.kind) && !(row.ticketId && (await privateThreadStillFits(row.ticketId, thread, account.kind)))) return { kind: 'skipped' };
    const locale = row.locale ?? 'ru';
    const hubUrl = getEnv().HUB_URL;
    // Суточное окно (WhatsApp, веха C5; 19.8, 19.20, CH-32): вне окна свободный текст не уходит никогда. Ответ ждёт
    // нового сообщения клиента, вместо него шаблон "есть ответ" (и запасное письмо очереди); прочие сообщения бота
    // пропускаются. Окно считается от последнего сообщения клиента в этом диалоге.
    const windowHours = adapter.capabilities.replyWindowHours;
    const windowOpen = !windowHours || (thread.lastInboundOn !== null && Date.now() - thread.lastInboundOn.getTime() < windowHours * 3_600_000);
    if (!windowOpen && notice?.notice !== 'wa_has_answer') {
      if (row.template !== 'channel_reply' || !row.ticketId) return { kind: 'skipped' };
      await askForWindow(row, thread);
      return { kind: 'wait' };
    }
    // Предел расходов WhatsApp достигнут (веха C5, CH-34, ответ владельца 0270, п. 2): не уходит ничего. Ответ
    // остаётся в портале, клиенту уходит запасное письмо очереди к недоставленной строке.
    if (account.kind === 'whatsapp_number' && (await spendLimitReached(SYSTEM, account.accountId, new Date()))) return { kind: 'skipped' };
    let templateLanguage: string | null = null;
    if (notice?.notice === 'wa_has_answer') {
      templateLanguage = await approvedTemplateLanguage(account.accountId, locale);
      if (!templateLanguage) return { kind: 'skipped' };
    }
    let message: NoticeText & { files?: OutboundFile[] };
    if (row.template === 'channel_reply') {
      if (!row.messageId || !row.ticketId) return { kind: 'skipped' };
      const reply = await messageForChannel(SYSTEM, row.messageId, row.ticketId);
      if (!reply) return { kind: 'skipped' };
      // Обращение стало личным или группа перепривязана после постановки: в группу проекта не уходит (C-T6, проверка C2).
      if (thread.kind === 'group' && reply.visibility !== 'org') return { kind: 'blocked', reason: 'ticket_private' };
      if (thread.kind === 'group' && thread.orgId !== reply.orgId) return { kind: 'blocked', reason: 'group_moved' };
      const t = createTranslator({ locale, messages: channelMessages(locale), namespace: 'channels.bot' });
      const answer = aiAnswerOf(row.payload);
      if (reply.authorType === 'ai' && (!answer || !(await canDeliverAiAnswer(SYSTEM, { ticketId: row.ticketId, messageId: row.messageId, payload: answer })))) return { kind: 'skipped' };
      if (answer?.clarify && reply.authorType === 'ai') {
        // Уточняющий вопрос: в группу не уходит (кнопки нажал бы любой участник), в личный диалог кнопками.
        if ((row.payload as { ai?: { group?: unknown } }).ai?.group === true) return { kind: 'skipped' };
        message = aiClarifyMessage(t, answer.clarify, row.messageId);
      } else if (answer && reply.authorType === 'ai') {
        // Ответ AI-помощника решением (CH-23): текст из опубликованного решения, как в письме; у сообщения AI в базе
        // только служебная строка. Кнопки идут в ту же функцию, что кнопки портала.
        // В группе без кнопок: их нажал бы любой участник (ответ владельца 0263, пункт 2).
        const group = (row.payload as { ai?: { group?: unknown } }).ai?.group === true;
        message = { text: aiAnswerText(t, answer), ...(group ? {} : { buttons: aiButtons(t, row.messageId) }), link: answer.linked ? { text: t('buttonOpenSolution'), url: `${hubUrl}/${locale}/help/a/${answer.articleNumber}` } : { text: t('buttonPortal'), url: `${hubUrl}/${locale}/tickets/SUP-${reply.number}` } };
      } else {
        // Файлы ответа (CH-18; веха C1, решение 9): канал с отправкой файлов получает проверенные файлы документами,
        // остальные (не проверены, больше предела) остаются в портале строкой "Файлы к ответу в портале".
        let files: OutboundFile[] = [];
        let left = reply.files;
        if (reply.files > 0 && adapter.capabilities.sendFileMb) {
          const got = await replyFilesForChannel(SYSTEM, row.messageId, adapter.capabilities.sendFileMb * 1024 * 1024);
          files = got.files.map((f) => ({ name: f.fileName, mime: f.mime, data: f.data }));
          left = got.left;
        }
        const text = left > 0 ? `${reply.body}\n\n${t('filesInPortal')}` : reply.body;
        // Неопознанному ссылки на портал нет: войти он не может (CH-14).
        message = reply.orgId === SERVICE_ORG_ID ? { text, files } : { text, files, link: { text: t('buttonPortal'), url: `${hubUrl}/${locale}/tickets/SUP-${reply.number}` } };
      }
    } else if (notice) {
      const deliverable = await noticeForDelivery(notice, thread, account.kind, locale);
      if (!deliverable) return { kind: 'skipped' };
      // Сообщение о статусе обращения в группу: только если группа всё ещё привязана к организации обращения.
      const noticeOrg = (row.payload as { orgId?: unknown }).orgId;
      if (thread.kind === 'group' && typeof noticeOrg === 'string' && thread.orgId !== noticeOrg) return { kind: 'blocked', reason: 'group_moved' };
      message = noticeText(deliverable, locale, hubUrl);
    } else return { kind: 'skipped' };
    // Ответ в цепочку: сообщение бота указывает, на что отвечает (группа проекта, веха C2).
    const replyTo = await replyTargetOf(row, thread);
    const out: OutboundMessage = {
      threadExternalId: thread.externalId,
      ...(replyTo ? { replyToExternalId: replyTo } : {}),
      text: adapter.capabilities.buttons ? message.text : buttonsAsText(message.text, message.buttons),
      ...(adapter.capabilities.buttons && message.buttons ? { buttons: message.buttons, ...(message.menu ? { menu: message.menu } : {}) } : {}),
      ...(message.link ? { link: message.link } : {}),
      // Клавиатура меню только у канала, который её показывает (веха C1, решение 6).
      ...(message.keyboard && adapter.capabilities.keyboard ? { keyboard: message.keyboard } : {}),
      ...(message.files?.length && adapter.capabilities.sendFileMb ? { files: message.files } : {}),
      ...(message.template && templateLanguage ? { template: { name: message.template.name, language: templateLanguage, params: message.template.params } } : {}),
      idempotencyKey: row.outboxId,
    };
    const result = await adapter.send(account, out);
    if (result.kind === 'sent') {
      if (row.ticketId)
        await withActor(SYSTEM, async (tx) => {
          await tx
            .insert(channelMessageRefs)
            .values({ threadId: thread.threadId, ticketId: row.ticketId as string, messageId: row.messageId, outboxId: row.outboxId, externalMessageId: result.externalMessageId.slice(0, 100), direction: 'out' })
            .onConflictDoNothing({ target: [channelMessageRefs.threadId, channelMessageRefs.externalMessageId] });
          // Ответ в личный диалог автора связывает его с обращением: следующие сообщения клиента пойдут в это обращение.
          // Связь с группой не включается заново: её снимает отвязка группы (проверка C2).
          if (row.template === 'channel_reply' && thread.kind !== 'group')
            await tx
              .insert(ticketChannelLinks)
              .values({ ticketId: row.ticketId as string, threadId: thread.threadId })
              .onConflictDoUpdate({ target: [ticketChannelLinks.ticketId, ticketChannelLinks.threadId], set: { isActive: true } });
        });
      return { kind: 'sent', externalId: `thread-${row.outboxId}` };
    }
    if (result.kind === 'retry') return { kind: 'retry', retryAfterMs: result.retryAfterMs };
    // Канал сам сказал, что окно закрыто (WhatsApp 131047): диалог не блокируется, ответ ждёт окна.
    if (result.kind === 'blocked' && result.reason === 'window_closed') {
      if (row.template !== 'channel_reply' || !row.ticketId) return { kind: 'skipped' };
      await askForWindow(row, thread);
      return { kind: 'wait' };
    }
    if (result.kind === 'blocked') {
      const reason = result.reason.slice(0, 200);
      await withActor(SYSTEM, async (tx) => {
        await tx.update(channelThreads).set({ status: 'blocked', statusReason: reason }).where(eq(channelThreads.threadId, thread.threadId));
        // Блокировку группы видно в журнале той же транзакцией (аудит удобства 06.12.2026, А9; план UX7, решение 2).
        await groupChangeAuditTx(tx, thread, 'blocked', reason);
      });
      // Человек заблокировал основной бот: уведомления в Telegram тоже прекращаются, с записью в журнал (HDH1, Б7).
      // Снимает отметку его следующее сообщение боту (inbound.ts, telegramReachable).
      if (result.reason === 'bot_blocked' && thread.kind !== 'group' && account.kind === 'telegram_bot' && usesEnvBot(account)) await markTelegramBlocked(thread.externalId);
      return { kind: 'blocked', reason: result.reason };
    }
    throw new Error(`канал: ${result.reason.slice(0, 100)}`);
  },
};
