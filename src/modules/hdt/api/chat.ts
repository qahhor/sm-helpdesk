import 'server-only';
import { type SystemActor, withActor } from '@/db/with-actor';
import { consumeRateLimit, rateKey, wakeAutomation } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import type { ClientContext } from '@/modules/hdu/api';
import { wakeOutbox } from '@/modules/hdn/api/outbox';
import { type ClientMessageSource, replyTx } from '../core/actions';
import { type ChatMessageRow, chatViewTx, goAsyncTx, openChatTicket, returnChatToLive, signalClientTypingTx, silentLiveChatsTx } from '../core/chat';
import { liveCandidates } from '../core/live-assign';
import { calendarFor } from '../core/sla';
import { nextWorkStart } from '../sla';
import { createTicketTx } from '../core/tickets';
import { HdtError } from '../error';
import { chatMessageInput, chatViewInput, parseInput } from '../input';
import { CHAT_CREATE_RULE, LIVE_SEEN_TIMEOUT_MIN, MAX_FILES_PER_MESSAGE, type Priority, type Queue } from '../pref';
import { loadSlaConfig } from '@/modules/hdr/api';
import { staffRoster } from '@/modules/hdu/api/automation';
import { agentAvailability } from '../schema';
import { and, eq, gte, inArray } from 'drizzle-orm';
import { titleFromDescription } from '../util';
import { tickets } from '../schema';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { appendChannelMessage } from './channel-intake';
import { assistantOnClientReply, startAssistant } from './ai';
import { availabilityTick, recheckLiveAssignee, tryAssignLiveChat } from './availability';
import { thanksOnClientReply } from './ai-messages';
import { refreshSlaAfterClient } from './jobs';

// Модуль hdt, слой api: онлайн-чат клиента в портале и в виджете (веха C3, ТЗ 19.9, 19.16, CH-36, CH-37; план C3,
// решения 1, 2 и 14; решение 0268). Организация и автор только из актора: сессия портала или токен виджета.

type ClientActorContext = Pick<ClientContext, 'actor'>;

export type ChatSendResult = { ticketId: string; number: number; created: boolean };

/**
 * Сообщение в чат. Есть открытое обращение из чата этого пользователя: сообщение продолжает его и возвращает живой
 * режим. Нет: создаётся обращение live с источником chat (вопрос, незначительное влияние, личное), дальше общий путь
 * нового обращения: сроки, помощник первой линии, правила. Предел частоты сообщений и предел создания обращений.
 */
const SYSTEM = { type: 'system', job: 'chat.mode' } as const;

/**
 * Где клиент пишет в чат: портал (сессия) или виджет (платформа проверенного токена). Задаёт сервер, не тело запроса.
 */
export type ChatPlace = ClientMessageSource;

export async function sendChatMessage(ctx: ClientActorContext, input: unknown, opts: { place?: ChatPlace; platform?: 'web' | 'android' | 'ios' } = {}): Promise<ChatSendResult> {
  const data = parseInput(chatMessageInput, input);
  const ids = [...new Set(data.attachmentIds)];
  if (ids.length > MAX_FILES_PER_MESSAGE) throw new HdtError('too_many_files');
  const limit = await consumeRateLimit(rateKey('chat-message:user', ctx.actor.userId), RATE_RULES.chatMessagePerUser);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });

  let open = await openChatTicket(ctx.actor);
  // Двойное нажатие или одновременная отправка из портала и виджета (проверка C3, находка 4): создаёт чат только один
  // запрос в 5 секунд, второй ждёт его и дописывает сообщение в уже созданный чат.
  if (!open && !(await consumeRateLimit(rateKey('chat-create:user', ctx.actor.userId), CHAT_CREATE_RULE)).allowed) {
    for (let i = 0; i < 10 && !open; i++) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      open = await openChatTicket(ctx.actor);
    }
    if (!open) throw new HdtError('rate_limited', { retryAfterSec: 5 });
  }
  if (open) {
    await replyTx(ctx.actor, open.number, data.body, ids, { source: opts.place ?? 'portal' });
    if (await returnChatToLive(SYSTEM, open.ticketId)) await recheckLiveAssignee(SYSTEM, open.ticketId);
    await refreshSlaAfterClient(open.ticketId);
    await assistantOnClientReply(open.ticketId);
    await thanksOnClientReply(open.ticketId);
    await wakeAutomation();
    return { ...open, created: false };
  }

  const create = await consumeRateLimit(rateKey('ticket-create:user', ctx.actor.userId), RATE_RULES.ticketCreatePerUser);
  if (!create.allowed) throw new HdtError('rate_limited', { retryAfterSec: create.retryAfterSec });
  const { ticketId, number } = await createTicketTx(ctx.actor, {
    title: titleFromDescription(data.body),
    description: data.body,
    type: 'question',
    impact: 'minor',
    visibility: 'private',
    attachmentIds: ids,
    locale: data.locale,
    source: 'chat',
    mode: 'live',
    // Контекст экрана только из виджета (решение 2): платформа из проверенного токена, остальное из подсказок.
    ...(opts.platform ? { context: { ...stripUndefined(data.context ?? {}), platform: opts.platform } } : {}),
  });
  await refreshSlaAfterClient(ticketId);
  // Помощник не включён (AI-обработка организации выключена, C-I10): модель не вызывается, чат сразу сотруднику.
  if (!(await startAssistant({ ticketId, orgId: ctx.actor.orgId }))) await tryAssignLiveChat(SYSTEM, ticketId);
  await wakeOutbox();
  await wakeAutomation();
  return { ticketId, number, created: true };
}

/**
 * Посетитель сайта передан сотруднику (веха C4; план C4, решение 6): чат распределяется на линии, как живой чат C3.
 * Вызывает модуль каналов после фиксации обращения.
 */
export async function startVisitorChat(system: SystemActor, ticketId: string): Promise<void> {
  if (system?.type !== 'system') throw new Error('Чат посетителя распределяет только система');
  await tryAssignLiveChat(SYSTEM, ticketId);
}

/**
 * Сообщение посетителя после передачи (веха C4; план C4, решение 6): от имени системы, как сообщение из канала, в
 * обращение его гостя. Обращение уже привязано к организации, закрыто или чужое: not_found (посетитель видит только
 * "разговор завершён"). Предел частоты как у чата клиента; чат возвращается в живой режим, AI-помощник не отвечает.
 */
export async function visitorChatMessage(system: SystemActor, input: { ticketId: string; guestUserId: string; body: string }): Promise<void> {
  if (system?.type !== 'system') throw new Error('Сообщение посетителя пишет только система');
  const data = parseInput(chatMessageInput, { body: input.body, attachmentIds: [] });
  const limit = await consumeRateLimit(rateKey('chat-message:user', input.guestUserId), RATE_RULES.chatMessagePerUser);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  // Проверка в транзакции записи под блокировкой строки обращения: закрытие ("Спам", "не клиент") или привязка,
  // зафиксированные между отдельной проверкой и записью, иначе дали бы сообщению переоткрыть закрытое обращение.
  const written = await appendChannelMessage(
    SYSTEM,
    { ticketId: input.ticketId, orgId: SERVICE_ORG_ID, authorId: input.guestUserId, body: data.body, source: 'chat', files: [] },
    {
      claim: async (tx) => {
        const [ticket] = await tx.select({ orgId: tickets.orgId, authorId: tickets.authorId, status: tickets.status }).from(tickets).where(eq(tickets.ticketId, input.ticketId)).limit(1).for('update');
        return Boolean(ticket && ticket.orgId === SERVICE_ORG_ID && ticket.authorId === input.guestUserId && ticket.status !== 'closed');
      },
      record: async () => {},
    },
  );
  if (!written) throw new HdtError('not_found');
  if (await returnChatToLive(SYSTEM, input.ticketId)) await recheckLiveAssignee(SYSTEM, input.ticketId);
  await refreshSlaAfterClient(input.ticketId);
}

/**
 * Минутный шаг онлайн-чата (задача tickets.minute, C3): перевод замолчавших чатов в обычный режим (CH-40), "Не на
 * линии" без рабочего места с освобождением живых чатов ушедших, распределение ждущих чатов, каждый своей транзакцией.
 */
export async function chatMinute(actor: SystemActor, now: Date = new Date()): Promise<{ offline: number; assigned: number; silenced: number }> {
  if (actor.type !== 'system') throw new Error('Шаг онлайн-чата выполняет только система');
  // Сначала молчание, потом доступность (проверка 07.12.2026): замолчавший чат становится обычным обращением и
  // остаётся за своим исполнителем; живые чаты ушедшего с линии шаг доступности освобождает и распределяет заново.
  let silenced = 0;
  for (const ticketId of await withActor(actor, (tx) => silentLiveChatsTx(tx, now, 100))) {
    try {
      if (await withActor(actor, (tx) => goAsyncTx(tx, ticketId, now))) silenced += 1;
    } catch (error) {
      console.error(`Чат ${ticketId} не переведён в обычный режим: ${error instanceof Error ? error.message : 'ошибка'}`);
    }
  }
  const { offline, assigned } = await availabilityTick(actor, now);
  if (silenced > 0) await wakeOutbox();
  return { offline, assigned, silenced };
}

export type ChatMessageView = Omit<ChatMessageRow, 'createdOn'> & { createdOn: string };
export type ChatView = {
  ticket: { number: number; mode: 'async' | 'live'; status: string; aiAnswering: boolean; assigned: boolean; staffOnline: boolean; working: boolean; dueOn: string | null; responded: boolean } | null;
  messages: ChatMessageView[];
};

/**
 * Чат клиента: состояние для полосы над перепиской (CH-39: отвечает AI, сотрудник на линии или срок ответа) и
 * сообщения после указанного (догрузка по сигналу потока, CH-41, CH-42). Сотрудник подписан "Поддержка Smartup":
 * имён сотрудников и их состояния в ответе нет, только признак "кто-то на линии".
 */
export async function chatView(ctx: ClientActorContext, input: unknown): Promise<ChatView> {
  const data = parseInput(chatViewInput, input);
  // state=1: только состояние для полосы чата, без сообщений (лёгкий запрос на каждый сигнал и опрос).
  const view = await chatViewTx(ctx.actor, data.after ?? null, data.state ? 0 : 100);
  if (!view) return { ticket: null, messages: [] };
  const t = view.ticket;
  const config = await loadSlaConfig(ctx.actor);
  const working = nextWorkStart(new Date(), calendarFor(config, t.priority as Priority)) === null;
  const staffOnline = working ? await anyoneOnline(t.queue as Queue) : false;
  return {
    ticket: {
      number: t.number,
      mode: t.mode,
      status: t.status,
      aiAnswering: t.aiState === 'active',
      assigned: t.assigned,
      staffOnline,
      working,
      dueOn: t.firstResponseDueOn?.toISOString() ?? null,
      responded: t.firstRespondedOn !== null,
    },
    messages: view.messages.map((m) => ({ ...m, createdOn: m.createdOn.toISOString() })),
  };
}

/** Есть ли на линии хоть один сотрудник, который может получить чат этой линии. Читает система: клиенту строки закрыты. */
async function anyoneOnline(queue: Queue): Promise<boolean> {
  const ids = liveCandidates(await staffRoster(), queue).map((m) => m.userId);
  if (ids.length === 0) return false;
  const border = new Date(Date.now() - LIVE_SEEN_TIMEOUT_MIN * 60_000);
  const rows = await withActor(SYSTEM, (tx) =>
    tx
      .select({ userId: agentAvailability.userId })
      .from(agentAvailability)
      .where(and(eq(agentAvailability.status, 'online'), gte(agentAvailability.seenOn, border), inArray(agentAvailability.userId, ids)))
      .limit(1),
  );
  return rows.length > 0;
}

/** "Клиент печатает" (CH-41): не чаще раза в 3 секунды, только в живом открытом чате, без записи. */
export async function chatTyping(ctx: ClientActorContext): Promise<void> {
  const limit = await consumeRateLimit(rateKey('chat-typing:user', ctx.actor.userId), RATE_RULES.chatTypingPerUser);
  if (!limit.allowed) return;
  const open = await openChatTicket(ctx.actor);
  if (open) await signalClientTypingTx(ctx.actor, open.ticketId);
}

const stripUndefined = <T extends Record<string, unknown>>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
