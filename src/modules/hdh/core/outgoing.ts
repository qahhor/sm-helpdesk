import 'server-only';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import type { Tx } from '@/db/client';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import type { ReplyChannels, ThreadOutboxRow, ThreadSender, ThreadSendOutcome } from '@/modules/hdc/api';
import { enqueueThreadTx } from '@/modules/hdn/api/outbox';
import { messageForChannel } from '@/modules/hdt/api/channel-intake';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import en from '../../../../messages/en.json';
import ru from '../../../../messages/ru.json';
import uz from '../../../../messages/uz.json';
import type { OutboundMessage } from '../adapter';
import { adapterFor } from '../adapters';
import { type ChannelNotice, noticeText } from '../notice-text';
import { CHANNEL_OF_KIND, MESSAGING_KINDS, type MessagingKind, type OutboxChannel, type UnavailableReason } from '../pref';
import { channelAccounts, channelMessageRefs, channelThreads, ticketChannelLinks } from '../schema';

// Модуль hdh, слой core: исходящие в канал (ТЗ 19.6 "куда уходит ответ"; CH-11, CH-17; план C0, решения 12, 13, 15).
// Ответ сотрудника всегда сохранён в портале; в канал уходит, только если сотрудник выбрал доступный канал. Строка
// очереди ставится в транзакции ответа (enqueueReplyTx), отправляет её фоновый процесс через адаптер (threadSender).
// Внешний идентификатор отправленного сообщения записывается ссылкой: по нему приходят отметки доставки и ответы.

const MESSAGES = { ru, uz, en } as const;
const SYSTEM: SystemActor = { type: 'system', job: 'channel.send' };
const isMessaging = (kind: string): kind is MessagingKind => (MESSAGING_KINDS as readonly string[]).includes(kind);

// --- Выбор канала в поле ответа (19.14) ---

export type ReplyChannelOption = {
  threadId: string;
  channel: OutboxChannel;
  accountName: string;
  available: boolean;
  reason: UnavailableReason | null;
};

export type ReplyChannelChoice = { options: ReplyChannelOption[]; defaultThreadId: string | null };

const reasonOf = (accountStatus: string, threadStatus: string): UnavailableReason | null =>
  accountStatus !== 'active' ? 'account_disabled' : threadStatus === 'blocked' ? 'thread_blocked' : threadStatus === 'closed' ? 'thread_closed' : null;

/**
 * Каналы для ответа: диалоги, связанные с обращением, и личные диалоги автора (план C0, решение 15). По умолчанию
 * канал последнего сообщения клиента, если оно пришло из канала и канал доступен; иначе "только портал".
 */
export async function replyChannelChoice(actor: StaffActor, input: { ticketId: string; authorId: string; lastClientFromChannel: boolean }): Promise<ReplyChannelChoice> {
  return withActor(actor, async (tx) => {
    const linked = await tx.select({ threadId: ticketChannelLinks.threadId }).from(ticketChannelLinks).where(eq(ticketChannelLinks.ticketId, input.ticketId)).limit(50);
    const rows = await tx
      .select({ threadId: channelThreads.threadId, threadStatus: channelThreads.status, kind: channelAccounts.kind, accountName: channelAccounts.name, accountStatus: channelAccounts.status })
      .from(channelThreads)
      .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
      .where(
        or(
          linked.length > 0 ? inArray(channelThreads.threadId, linked.map((l) => l.threadId)) : undefined,
          and(eq(channelThreads.kind, 'private'), eq(channelThreads.userId, input.authorId)),
        ),
      )
      .limit(20);
    const options = rows.flatMap((row): ReplyChannelOption[] => {
      if (!isMessaging(row.kind)) return [];
      const reason = reasonOf(row.accountStatus, row.threadStatus);
      return [{ threadId: row.threadId, channel: CHANNEL_OF_KIND[row.kind], accountName: row.accountName, available: reason === null, reason }];
    });
    let defaultThreadId: string | null = null;
    if (input.lastClientFromChannel) {
      const last = (
        await tx
          .select({ threadId: channelMessageRefs.threadId })
          .from(channelMessageRefs)
          .where(and(eq(channelMessageRefs.ticketId, input.ticketId), eq(channelMessageRefs.direction, 'in')))
          .orderBy(desc(channelMessageRefs.createdOn))
          .limit(1)
      )[0];
      defaultThreadId = options.find((o) => o.threadId === last?.threadId && o.available)?.threadId ?? null;
    }
    return { options, defaultThreadId };
  });
}

/** Ответ сотрудника в канал: в транзакции ответа под актором сотрудника. Канал недоступен или чужой: null. */
export const replyChannelsImpl: ReplyChannels = {
  async enqueueReplyTx(tx: Tx, input) {
    const row = (
      await tx
        .select({ threadId: channelThreads.threadId, kind: channelAccounts.kind, accountStatus: channelAccounts.status, threadStatus: channelThreads.status, threadKind: channelThreads.kind, userId: channelThreads.userId })
        .from(channelThreads)
        .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
        .where(eq(channelThreads.threadId, input.threadId))
        .limit(1)
    )[0];
    if (!row || !isMessaging(row.kind) || reasonOf(row.accountStatus, row.threadStatus) !== null) return null;
    // Канал этого обращения: диалог связан с ним или это личный диалог автора. Чужой диалог не выбирается.
    const linked = (await tx.select({ linkId: ticketChannelLinks.linkId }).from(ticketChannelLinks).where(and(eq(ticketChannelLinks.ticketId, input.ticketId), eq(ticketChannelLinks.threadId, input.threadId))).limit(1)).length > 0;
    if (!linked && !(row.threadKind === 'private' && row.userId === input.authorId)) return null;
    const outboxId = await enqueueThreadTx(tx, {
      channel: CHANNEL_OF_KIND[row.kind],
      threadId: row.threadId,
      template: 'channel_reply',
      payload: {},
      ticketId: input.ticketId,
      messageId: input.messageId,
      locale: input.locale,
    });
    return { outboxId };
  },
};

// --- Отправка (фоновый процесс) ---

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
    const locale = row.locale ?? 'ru';
    const hubUrl = getEnv().HUB_URL;
    let message: { text: string; buttons?: { text: string; data: string }[]; link?: { text: string; url: string } };
    if (row.template === 'channel_reply') {
      if (!row.messageId || !row.ticketId) return { kind: 'skipped' };
      const reply = await messageForChannel(SYSTEM, row.messageId, row.ticketId);
      if (!reply) return { kind: 'skipped' };
      const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'channels.bot' });
      // Файлы ответа остаются в портале: адаптер вехи C0 отправляет только текст (CH-18, план C0, решение 16).
      const text = reply.files > 0 ? `${reply.body}\n\n${t('filesInPortal')}` : reply.body;
      // Неопознанному ссылки на портал нет: войти он не может (CH-14).
      message = reply.orgId === SERVICE_ORG_ID ? { text } : { text, link: { text: t('buttonPortal'), url: `${hubUrl}/${locale}/tickets/SUP-${reply.number}` } };
    } else if (notice) {
      message = noticeText(notice, locale, hubUrl);
    } else return { kind: 'skipped' };
    const out: OutboundMessage = {
      threadExternalId: thread.externalId,
      text: adapter.capabilities.buttons ? message.text : buttonsAsText(message.text, message.buttons),
      ...(adapter.capabilities.buttons && message.buttons ? { buttons: message.buttons } : {}),
      ...(message.link ? { link: message.link } : {}),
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
          if (row.template === 'channel_reply')
            await tx
              .insert(ticketChannelLinks)
              .values({ ticketId: row.ticketId as string, threadId: thread.threadId })
              .onConflictDoUpdate({ target: [ticketChannelLinks.ticketId, ticketChannelLinks.threadId], set: { isActive: true } });
        });
      return { kind: 'sent', externalId: `thread-${row.outboxId}` };
    }
    if (result.kind === 'retry') return { kind: 'retry', retryAfterMs: result.retryAfterMs };
    if (result.kind === 'blocked') {
      await withActor(SYSTEM, (tx) => tx.update(channelThreads).set({ status: 'blocked', statusReason: result.reason.slice(0, 200) }).where(eq(channelThreads.threadId, thread.threadId)));
      return { kind: 'blocked', reason: result.reason };
    }
    throw new Error(`канал: ${result.reason.slice(0, 100)}`);
  },
};
