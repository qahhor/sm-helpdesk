import 'server-only';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import type { Tx } from '@/db/client';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import type { AiChannelAnswer, ReplyChannels, ThreadOutboxRow, ThreadSender, ThreadSendOutcome } from '@/modules/hdc/api';
import { enqueueThreadTx } from '@/modules/hdn/api/outbox';
import { messageForChannel, replyFilesForChannel } from '@/modules/hdt/api/channel-intake';
import { channelOwnerInTx } from '@/modules/hdu/api/channel-senders';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import en from '../../../../messages/en.json';
import ru from '../../../../messages/ru.json';
import uz from '../../../../messages/uz.json';
import type { OutboundFile, OutboundMessage } from '../adapter';
import { adapterFor } from '../adapters';
import { type ChannelNotice, type NoticeText, noticeText } from '../notice-text';
import { AI_PREFIX, CHANNEL_OF_KIND, IDENTITY_OF_KIND, MESSAGING_KINDS, type MessagingKind, type OutboxChannel, type UnavailableReason } from '../pref';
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
export const replyChannelsImpl: ReplyChannels & {
  enqueueReplyTx(tx: Tx, input: Parameters<ReplyChannels['enqueueReplyTx']>[1] & { answer?: AiChannelAnswer }): Promise<{ outboxId: string } | null>;
} = {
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
      payload: 'answer' in input && input.answer ? { ai: input.answer } : {},
      ticketId: input.ticketId,
      messageId: input.messageId,
      locale: input.locale,
    });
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
};

// --- Отправка (фоновый процесс) ---

function aiAnswerOf(payload: Record<string, unknown>): AiChannelAnswer | null {
  const ai = payload.ai as Partial<AiChannelAnswer> | undefined;
  if (!ai || typeof ai.solutionTitle !== 'string' || !Array.isArray(ai.lines) || typeof ai.articleNumber !== 'number') return null;
  return { solutionTitle: ai.solutionTitle, lines: ai.lines.filter((l): l is string => typeof l === 'string'), articleNumber: ai.articleNumber, linked: ai.linked !== false };
}

/** Текст ответа решением: вступление с заголовком и шаги решения. Telegram принимает до 4096 знаков. */
function aiAnswerText(t: (key: 'aiAnswer', values: { title: string }) => string, answer: AiChannelAnswer): string {
  const head = t('aiAnswer', { title: answer.solutionTitle.replace(/\s+/gu, ' ').trim().slice(0, 200) });
  const steps = answer.lines.join('\n').trim();
  const text = steps ? `${head}\n\n${steps}` : head;
  return Array.from(text).length > 3500 ? `${Array.from(text).slice(0, 3499).join('')}…` : text;
}

/** Кнопки ответа AI-помощника: "a:<h|n|s>:<сообщение>", не длиннее 64 байт (Telegram). */
function aiButtons(t: (key: 'buttonHelped' | 'buttonNotHelped' | 'buttonNeedStaff') => string, messageId: string): { text: string; data: string }[] {
  return [
    { text: t('buttonHelped'), data: `${AI_PREFIX}h:${messageId}` },
    { text: t('buttonNotHelped'), data: `${AI_PREFIX}n:${messageId}` },
    { text: t('buttonNeedStaff'), data: `${AI_PREFIX}s:${messageId}` },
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
    const locale = row.locale ?? 'ru';
    const hubUrl = getEnv().HUB_URL;
    let message: NoticeText & { files?: OutboundFile[] };
    if (row.template === 'channel_reply') {
      if (!row.messageId || !row.ticketId) return { kind: 'skipped' };
      const reply = await messageForChannel(SYSTEM, row.messageId, row.ticketId);
      if (!reply) return { kind: 'skipped' };
      const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'channels.bot' });
      const answer = aiAnswerOf(row.payload);
      if (answer && reply.authorType === 'ai') {
        // Ответ AI-помощника решением (CH-23): текст из опубликованного решения, как в письме; у сообщения AI в базе
        // только служебная строка. Кнопки идут в ту же функцию, что кнопки портала.
        message = { text: aiAnswerText(t, answer), buttons: aiButtons(t, row.messageId), link: answer.linked ? { text: t('buttonOpenSolution'), url: `${hubUrl}/${locale}/help/a/${answer.articleNumber}` } : { text: t('buttonPortal'), url: `${hubUrl}/${locale}/tickets/SUP-${reply.number}` } };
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
      message = noticeText(notice, locale, hubUrl);
    } else return { kind: 'skipped' };
    const out: OutboundMessage = {
      threadExternalId: thread.externalId,
      text: adapter.capabilities.buttons ? message.text : buttonsAsText(message.text, message.buttons),
      ...(adapter.capabilities.buttons && message.buttons ? { buttons: message.buttons } : {}),
      ...(message.link ? { link: message.link } : {}),
      // Клавиатура меню только у канала, который её показывает (веха C1, решение 6).
      ...(message.keyboard && adapter.capabilities.keyboard ? { keyboard: message.keyboard } : {}),
      ...(message.files?.length && adapter.capabilities.sendFileMb ? { files: message.files } : {}),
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
