import 'server-only';
import { type SystemActor, withActor } from '@/db/with-actor';
import { consumeRateLimit, rateKey, wakeAutomation } from '@/modules/hdc/api';
import { RATE_RULES } from './rate-rules';
import type { ClientContext } from '@/modules/hdu/api';
import { wakeOutbox } from '@/modules/hdn/api/outbox';
import { type ClientMessageSource, replyTx } from '../core/actions';
import { isClientKeyConflict, type KeyedSend, sentWithKeyTx } from '../core/client-key';
import { type ChatMessageRow, chatViewTx, goAsyncTx, liveChatsTx, openChatTicket, returnChatToLive, signalClientTypingTx, silentLiveChatsTx } from '../core/chat';
import { liveCandidates } from '../core/live-assign';
import { calendarFor, liveSlaMinutes } from '../core/sla';
import { nextWorkStart } from '../sla';
import { createTicketTx } from '../core/tickets';
import { HdtError } from '../error';
import { chatMessageInput, chatViewInput, parseInput } from '../input';
import { CHAT_CREATE_RULE, LIVE_SEEN_TIMEOUT_MIN, MAX_FILES_PER_MESSAGE, type Priority, type Queue } from '../pref';
import { loadSlaConfig } from '@/modules/hdr/api';
import { staffRoster } from '@/modules/hdu/api/automation';
import { chatEnabledOrgIds, clientChatEnabled } from '@/modules/hdu/api/orgs';
import { agentAvailability } from '../schema';
import { and, eq, gte, inArray } from 'drizzle-orm';
import { titleFromDescription } from '../util';
import { tickets } from '../schema';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { appendChannelMessage, type IntakeFile } from './channel-intake';
import { assistantOnClientReply, startAssistant } from './ai';
import { availabilityTick, recheckLiveAssignee, tryAssignLiveChat } from './availability';
import { thanksOnClientReply } from './ai-messages';
import { refreshSlaAfterClient } from './jobs';
import { waitGameAfter } from './timings';

// Модуль hdt, слой api: онлайн-чат клиента в портале и в виджете (веха C3, ТЗ 19.9, 19.16, CH-36, CH-37; план C3,
// решения 1, 2 и 14; решение 0268). Организация и автор только из актора: сессия портала или токен виджета.

type ClientActorContext = Pick<ClientContext, 'actor'>;

/**
 * created: сообщение создало обращение. duplicate: повтор с ключом клиента, уже записанным раньше (C7, поток Д):
 * ничего не записано, ticketId, number и messageId указывают на записанное. messageId нет у первого сообщения чата
 * (его текст в описании обращения).
 */
export type ChatSendResult = { ticketId: string; number: number; created: boolean; duplicate: boolean; messageId: string | null };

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

/**
 * Чат с поддержкой включён организации клиента (решение 0304), иначе chat_disabled. Проверяют все точки входа чата
 * клиента в портале и виджете: сообщение, догрузка, "печатает". Чат посетителя сайта (C4) идёт своими функциями.
 */
export async function requireClientChat(ctx: ClientActorContext): Promise<void> {
  if (!(await clientChatEnabled(ctx.actor))) throw new HdtError('chat_disabled');
}

export async function sendChatMessage(ctx: ClientActorContext, input: unknown, opts: { place?: ChatPlace; platform?: 'web' | 'android' | 'ios' } = {}): Promise<ChatSendResult> {
  const data = parseInput(chatMessageInput, input);
  await requireClientChat(ctx);
  const ids = [...new Set(data.attachmentIds)];
  if (ids.length > MAX_FILES_PER_MESSAGE) throw new HdtError('too_many_files');
  // Повтор отправки с ключом клиента (C7, поток Д): уже записанное возвращается до пределов частоты, повторы после
  // сбоя их не расходуют. Автор ключа только из актора.
  const key = data.clientKey;
  if (key) {
    const sent = await keyedSend(ctx, key);
    if (sent) return sent;
  }
  try {
    return await writeChatMessage(ctx, data, ids, opts);
  } catch (error) {
    // Одновременная попытка с тем же ключом записала первой (частичный уникальный индекс): возвращается её запись.
    const sent = key && isClientKeyConflict(error) ? await keyedSend(ctx, key) : null;
    if (sent) return sent;
    throw error;
  }
}

async function keyedSend(ctx: ClientActorContext, key: string): Promise<ChatSendResult | null> {
  const sent: KeyedSend | null = await withActor(ctx.actor, (tx) => sentWithKeyTx(tx, ctx.actor.userId, key));
  return sent ? { ...sent, created: false, duplicate: true } : null;
}

/** После ответа клиента в чат: живой режим, сроки, помощник, благодарность, правила. */
async function afterChatReply(own: { ticketId: string; orgId: string }): Promise<void> {
  const { ticketId } = own;
  if (await returnChatToLive({ ...SYSTEM, wide: 'cross' }, ticketId)) await recheckLiveAssignee({ ...SYSTEM, wide: 'cross' }, ticketId);
  await refreshSlaAfterClient(own);
  await assistantOnClientReply(own);
  await thanksOnClientReply(own);
  await wakeAutomation();
}

async function writeChatMessage(
  ctx: ClientActorContext,
  data: ReturnType<typeof chatMessageInput.parse>,
  ids: string[],
  opts: { place?: ChatPlace; platform?: 'web' | 'android' | 'ios' },
): Promise<ChatSendResult> {
  const limit = await consumeRateLimit(rateKey('chat-message:user', ctx.actor.userId), RATE_RULES.chatMessagePerUser);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const clientKey = data.clientKey ? { clientKey: data.clientKey } : {};

  // Страница обращения-чата в портале (C7): сообщение в это обращение, права и видимость проверяет replyTx. Только
  // обращение из чата: ответ в обычное обращение идёт своим путём с пределом ticket-reply (проверка C7, С1).
  if (data.number !== undefined) {
    const reply = await replyTx(ctx.actor, data.number, data.body, ids, { source: opts.place ?? 'portal', onlyChat: true, ...clientKey });
    if (!reply.duplicate) await afterChatReply({ ticketId: reply.ticketId, orgId: ctx.actor.orgId });
    return { ticketId: reply.ticketId, number: reply.number, created: false, duplicate: reply.duplicate, messageId: reply.messageId };
  }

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
    const reply = await replyTx(ctx.actor, open.number, data.body, ids, { source: opts.place ?? 'portal', ...clientKey });
    // Повтор первого сообщения, пока первая попытка создавала обращение: ключ уже у обращения, второго нет.
    if (reply.duplicate) return { ticketId: reply.ticketId, number: reply.number, created: false, duplicate: true, messageId: reply.messageId };
    await afterChatReply({ ticketId: open.ticketId, orgId: ctx.actor.orgId });
    return { ...open, created: false, duplicate: false, messageId: reply.messageId };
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
    ...clientKey,
  });
  await refreshSlaAfterClient({ ticketId, orgId: ctx.actor.orgId });
  // Помощник не включён (AI-обработка организации выключена, C-I10): модель не вызывается, чат сразу сотруднику.
  if (!(await startAssistant({ ticketId, orgId: ctx.actor.orgId }))) await tryAssignLiveChat({ ...SYSTEM, wide: 'cross' }, ticketId);
  await wakeOutbox();
  await wakeAutomation();
  return { ticketId, number, created: true, duplicate: false, messageId: null };
}

/**
 * Посетитель сайта передан сотруднику (веха C4; план C4, решение 6): чат распределяется на линии, как живой чат C3.
 * Вызывает модуль каналов после фиксации обращения.
 */
export async function startVisitorChat(system: SystemActor, ticketId: string): Promise<void> {
  if (system?.type !== 'system') throw new Error('Чат посетителя распределяет только система');
  await tryAssignLiveChat({ ...SYSTEM, wide: 'cross' }, ticketId);
}

/**
 * Сообщение посетителя после передачи (веха C4; план C4, решение 6): от имени системы, как сообщение из канала, в
 * обращение его гостя. Обращение уже привязано к организации, закрыто или чужое: not_found (посетитель видит только
 * "разговор завершён"). Предел частоты как у чата клиента; чат возвращается в живой режим, AI-помощник не отвечает.
 */
export async function visitorChatMessage(system: SystemActor, input: { ticketId: string; guestUserId: string; body: string; clientKey?: string; files?: IntakeFile[] }): Promise<void> {
  if (system?.type !== 'system') throw new Error('Сообщение посетителя пишет только система');
  const data = parseInput(chatMessageInput, { body: input.body, attachmentIds: [], ...(input.clientKey ? { clientKey: input.clientKey } : {}) });
  // Повтор отправки посетителя с тем же ключом (C7, поток Д): уже записанное, пределы частоты не расходуются. Автор
  // ключа - гость сессии посетителя (из сессии по токену, не из запроса).
  const key = data.clientKey;
  // Обращение могли уже привязать к организации клиента: свой ключ ищется во всех.
  if (key && (await withActor({ ...SYSTEM, wide: 'self' }, (tx) => sentWithKeyTx(tx, input.guestUserId, key)))) return;
  const limit = await consumeRateLimit(rateKey('chat-message:user', input.guestUserId), RATE_RULES.chatMessagePerUser);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  let duplicate = false;
  // Проверка в транзакции записи под блокировкой строки обращения: закрытие ("Спам", "не клиент") или привязка,
  // зафиксированные между отдельной проверкой и записью, иначе дали бы сообщению переоткрыть закрытое обращение.
  const written = await appendChannelMessage(
    { ...SYSTEM, orgId: SERVICE_ORG_ID },
    { ticketId: input.ticketId, orgId: SERVICE_ORG_ID, authorId: input.guestUserId, body: data.body, source: 'chat', files: input.files ?? [], ...(key ? { clientKey: key } : {}) },
    {
      claim: async (tx) => {
        const [ticket] = await tx.select({ orgId: tickets.orgId, authorId: tickets.authorId, status: tickets.status }).from(tickets).where(eq(tickets.ticketId, input.ticketId)).limit(1).for('update');
        // Одновременная попытка с тем же ключом записала, пока эта ждала блокировки строки обращения.
        if (key && (await sentWithKeyTx(tx, input.guestUserId, key))) {
          duplicate = true;
          return false;
        }
        return Boolean(ticket && ticket.orgId === SERVICE_ORG_ID && ticket.authorId === input.guestUserId && ticket.status !== 'closed');
      },
      record: async () => {},
    },
  );
  if (duplicate) return;
  if (!written) throw new HdtError('not_found');
  if (await returnChatToLive({ ...SYSTEM, wide: 'cross' }, input.ticketId)) await recheckLiveAssignee({ ...SYSTEM, wide: 'cross' }, input.ticketId);
  await refreshSlaAfterClient({ ticketId: input.ticketId, orgId: SERVICE_ORG_ID });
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
  const toAsync = async (ticketId: string, opts: { withoutSilence?: boolean } = {}) => {
    try {
      if (await withActor(actor, (tx) => goAsyncTx(tx, ticketId, now, opts))) silenced += 1;
    } catch (error) {
      console.error(`Чат ${ticketId} не переведён в обычный режим: ${error instanceof Error ? error.message : 'ошибка'}`);
    }
  };
  for (const ticketId of await withActor(actor, (tx) => silentLiveChatsTx(tx, now, 100))) await toAsync(ticketId);
  // Чат выключили организации (решение 0304): её живые чаты становятся обычными обращениями тем же переходом, что после
  // молчания, не дожидаясь 10 минут; клиент отвечает в обращении. Чаты посетителей сайта ("Неопознанные") не трогаются.
  const live = await withActor(actor, (tx) => liveChatsTx(tx, SERVICE_ORG_ID, 500));
  const enabled = await chatEnabledOrgIds(actor, live.map((chat) => chat.orgId));
  for (const chat of live) if (!enabled.has(chat.orgId)) await toAsync(chat.ticketId, { withoutSilence: true });
  const { offline, assigned } = await availabilityTick(actor, now);
  if (silenced > 0) await wakeOutbox();
  return { offline, assigned, silenced };
}

export type ChatMessageView = Omit<ChatMessageRow, 'createdOn'> & { createdOn: string };
export type ChatView = {
  /** Только без открытого чата (пустой экран): срок ответа для строки "Отвечаем в течение ~N мин" (CR-1). */
  replyMinutes?: number | null;
  ticket: {
    number: number;
    mode: 'async' | 'live';
    status: string;
    aiAnswering: boolean;
    assigned: boolean;
    staffOnline: boolean;
    working: boolean;
    dueOn: string | null;
    responded: boolean;
    /** Последнее сообщение клиента без ответа после него (план GAME1, решение 0460). */
    awaitingSince: string | null;
    /** Через сколько секунд ожидания предложить мини-игру; null: выключено или сейчас не к месту. */
    waitGameAfter: number | null;
  } | null;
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
  if (!view) return { replyMinutes: await chatReplyMinutes(), ticket: null, messages: [] };
  const t = view.ticket;
  const config = await loadSlaConfig(ctx.actor);
  const working = nextWorkStart(new Date(), calendarFor(config, t.priority as Priority)) === null;
  const staffOnline = working ? await anyoneOnline(t.queue as Queue) : false;
  const aiAnswering = t.aiState === 'active';
  // Настройка игры читается, только когда клиент ждёт ответа в живом чате: лёгкий запрос полосы не растёт. Приглашение
  // обещает "Сотрудник скоро ответит", поэтому только когда сотрудник в чате или кто-то на линии в рабочее время; иначе
  // полоса показывает срок ("ответит до завтра") и игру не предлагаем (решение 0462).
  const soon = t.assigned || staffOnline;
  const waitGame = t.mode === 'live' && !aiAnswering && soon && t.awaitingSince !== null ? await waitGameAfter() : null;
  return {
    ticket: {
      number: t.number,
      mode: t.mode,
      status: t.status,
      aiAnswering,
      assigned: t.assigned,
      staffOnline,
      working,
      dueOn: t.firstResponseDueOn?.toISOString() ?? null,
      responded: t.firstRespondedOn !== null,
      awaitingSince: t.awaitingSince?.toISOString() ?? null,
      waitGameAfter: waitGame,
    },
    messages: view.messages.map((m) => ({ ...m, createdOn: m.createdOn.toISOString() })),
  };
}

/** Есть ли на линии хоть один сотрудник, который может получить чат этой линии. Читает система: клиенту строки закрыты. */
/**
 * Срок ответа для шапки чата (пункт Crisp CR-1, решение 0389 п.14): срок первого ответа живого чата из настройки
 * портала, только в рабочее время, иначе null. Это обещание поддержки, а не замер: замер по всем организациям клиенту
 * под его актором не виден. Данных клиентов и сотрудников в ответе нет.
 */
export async function chatReplyMinutes(now: Date = new Date()): Promise<number | null> {
  const config = await loadSlaConfig({ ...SYSTEM, wide: 'portal' });
  if (nextWorkStart(now, config.calendar) !== null) return null;
  return withActor({ ...SYSTEM, wide: 'portal' }, (tx) => liveSlaMinutes(tx));
}

async function anyoneOnline(queue: Queue): Promise<boolean> {
  const ids = liveCandidates(await staffRoster(), queue).map((m) => m.userId);
  if (ids.length === 0) return false;
  const border = new Date(Date.now() - LIVE_SEEN_TIMEOUT_MIN * 60_000);
  const rows = await withActor({ ...SYSTEM, wide: 'portal' }, (tx) =>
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
