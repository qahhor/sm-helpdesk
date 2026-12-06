import 'server-only';
import { type SystemActor, withActor } from '@/db/with-actor';
import { consumeRateLimit, rateKey, wakeAutomation } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import type { ClientContext } from '@/modules/hdu/api';
import { wakeOutbox } from '@/modules/hdn/api/outbox';
import { type ClientMessageSource, replyTx } from '../core/actions';
import { goAsyncTx, openChatTicket, returnChatToLive, silentLiveChatsTx } from '../core/chat';
import { createTicketTx } from '../core/tickets';
import { HdtError } from '../error';
import { chatMessageInput, parseInput } from '../input';
import { MAX_FILES_PER_MESSAGE } from '../pref';
import { titleFromDescription } from '../util';
import { assistantOnClientReply, startAssistant } from './ai';
import { availabilityTick, tryAssignLiveChat } from './availability';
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

export async function sendChatMessage(ctx: ClientActorContext, input: unknown, opts: { place?: ChatPlace } = {}): Promise<ChatSendResult> {
  const data = parseInput(chatMessageInput, input);
  const ids = [...new Set(data.attachmentIds)];
  if (ids.length > MAX_FILES_PER_MESSAGE) throw new HdtError('too_many_files');
  const limit = await consumeRateLimit(rateKey('chat-message:user', ctx.actor.userId), RATE_RULES.chatMessagePerUser);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });

  const open = await openChatTicket(ctx.actor);
  if (open) {
    await replyTx(ctx.actor, open.number, data.body, ids, { source: opts.place ?? 'portal' });
    await returnChatToLive(SYSTEM, open.ticketId);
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
  });
  await refreshSlaAfterClient(ticketId);
  // Помощник не включён (AI-обработка организации выключена, C-I10): модель не вызывается, чат сразу сотруднику.
  if (!(await startAssistant({ ticketId, orgId: ctx.actor.orgId }))) await tryAssignLiveChat(SYSTEM, ticketId);
  await wakeOutbox();
  await wakeAutomation();
  return { ticketId, number, created: true };
}

/**
 * Минутный шаг онлайн-чата (задача tickets.minute, C3): "Не на линии" без рабочего места, распределение ждущих
 * чатов, перевод замолчавших чатов в обычный режим (CH-40), каждый своей транзакцией.
 */
export async function chatMinute(actor: SystemActor, now: Date = new Date()): Promise<{ offline: number; assigned: number; silenced: number }> {
  if (actor.type !== 'system') throw new Error('Шаг онлайн-чата выполняет только система');
  const { offline, assigned } = await availabilityTick(actor, now);
  let silenced = 0;
  for (const ticketId of await withActor(actor, (tx) => silentLiveChatsTx(tx, now, 100))) {
    try {
      if (await withActor(actor, (tx) => goAsyncTx(tx, ticketId, now))) silenced += 1;
    } catch (error) {
      console.error(`Чат ${ticketId} не переведён в обычный режим: ${error instanceof Error ? error.message : 'ошибка'}`);
    }
  }
  if (silenced > 0) await wakeOutbox();
  return { offline, assigned, silenced };
}
