import 'server-only';
import { adminGuards } from '@/modules/hdc/api';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import { type SystemActor, withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { staffRoster } from '@/modules/hdu/api/automation';
import {
  type AvailabilityRow,
  assignLiveChatTx,
  availabilityRowsTx,
  liveChatsOfAbsentTx,
  liveChatsOfTx,
  type LiveAssignResult,
  offlineMissingTx,
  offlineStaleTx,
  releaseUnavailableAssigneeTx,
  setMaxLiveChatsTx,
  setOwnAvailabilityTx,
  touchOwnAvailabilityTx,
  waitingLiveChatsTx,
} from '../core/live-assign';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { agentAvailability } from '../schema';
import { AVAILABILITY_STATUSES, LIVE_CHAT_ROLES, MAX_LIVE_CHATS_LIMIT } from '../pref';
import { logFailure, requireSystem } from '../guard';

/** Проверка администратора общая для всех модулей (решение 0656). */
const { requireAdmin } = adminGuards(HdtError);

// Модуль hdt, слой api: доступность сотрудников для онлайн-чата и распределение живых чатов (веха C3, ТЗ 19.9,
// CH-38, CH-39; план C3, решения 4-6; решение 0268). Состояние сотрудник задаёт только себе, предел меняет
// администратор, распределяет система.

const statusInput = z.object({ status: z.enum(AVAILABILITY_STATUSES) }).strict();
const maxInput = z.object({ userId: z.uuid(), max: z.number().int().min(1).max(MAX_LIVE_CHATS_LIMIT) }).strict();

export const canGoLive = (role: string) => (LIVE_CHAT_ROLES as readonly string[]).includes(role);

/**
 * Своё состояние "На линии / Отошёл / Не на линии". Вышел на линию: ему сразу назначаются ждущие чаты его линии. Ушёл
 * с линии: его живые чаты переходят тем, кто на линии, или ждут в очереди (проверка 07.12.2026).
 */
export async function setAvailability(ctx: Pick<StaffContext, 'actor'>, input: unknown, now: Date = new Date()): Promise<void> {
  const data = parseInput(statusInput, input);
  if (!canGoLive(ctx.actor.staffRole)) throw new HdtError('forbidden');
  await setOwnAvailabilityTx(ctx.actor, data.status, now);
  // Сбой распределения не превращает сохранённое состояние в ошибку (проверка C3, находка 13).
  // Сбой пишется в журнал работы: чаты, оставшиеся за ушедшим, снимет следующий шаг chat.tick (HDT2, К14, К24).
  if (data.status === 'online') await distributeWaitingChats({ type: 'system', job: 'chat.assign', wide: 'cross' }, now).catch(logFailure('chat.distribute_failed', 0));
  else await releaseLiveChatsOf({ type: 'system', job: 'chat.assign', wide: 'cross' }, [ctx.actor.userId], now).catch(logFailure('chat.release_failed', 0));
}

/**
 * Выход из портала (план C3, решение 4): сотрудник становится "Не на линии", его живые чаты распределяются заново.
 * Строка доступности не заводится тому, кто на линию не выходил. Сбой не мешает выходу: ошибка только в журнале работы.
 */
export async function signOutAvailability(ctx: Pick<StaffContext, 'actor'>, now: Date = new Date()): Promise<void> {
  try {
    if (!canGoLive(ctx.actor.staffRole)) return;
    const [row] = await withActor(ctx.actor, (tx) => tx.select({ status: agentAvailability.status }).from(agentAvailability).where(eq(agentAvailability.userId, ctx.actor.userId)).limit(1));
    if (!row || row.status === 'offline') return;
    await setAvailability(ctx, { status: 'offline' }, now);
  } catch (error) {
    console.error(`Выход: состояние "Не на линии" не поставлено: ${error instanceof Error ? error.message : 'ошибка'}`);
  }
}

/**
 * Сотрудники ушли с линии (вручную, выходом из портала или шагом chat.tick): каждый их живой открытый чат
 * перепроверяется, недоступный исполнитель снимается и чат назначается заново, как при возврате в живой режим
 * (событие истории и журнал аудита в транзакции снятия и в транзакции назначения). Возвращает число чатов.
 */
async function releaseLiveChatsOf(actor: SystemActor, userIds: readonly string[], now: Date): Promise<number> {
  requireSystem(actor);
  if (userIds.length === 0) return 0;
  const chats = await withActor(actor, (tx) => liveChatsOfTx(tx, userIds));
  for (const ticketId of chats) await recheckLiveAssignee(actor, ticketId, now);
  return chats.length;
}

/** Признак открытого рабочего места: перепроверка потока событий сотрудника раз в минуту. Сбой не мешает потоку. */
export async function touchAvailability(ctx: Pick<StaffContext, 'actor'>, now: Date = new Date()): Promise<void> {
  if (!canGoLive(ctx.actor.staffRole)) return;
  await touchOwnAvailabilityTx(ctx.actor, now).catch(logFailure('chat.touch_failed', undefined));
}

/** Предел одновременных чатов сотрудника (решение 4): только администратор. */
export async function setMaxLiveChats(ctx: Pick<StaffContext, 'actor'>, input: unknown): Promise<void> {
  const data = parseInput(maxInput, input);
  requireAdmin(ctx);
  // Только сотрудник с ролью чата (проверка C3, находка 9): не клиент и не несуществующий пользователь.
  if (!(await staffRoster()).some((m) => m.userId === data.userId && canGoLive(m.role))) throw new HdtError('invalid_input');
  // Строки ещё нет (сотрудник не выходил на линию): система заводит её "Не на линии", дальше предел ставит администратор.
  await withActor({ type: 'system', job: 'chat.availability', wide: 'portal' }, (tx) => tx.insert(agentAvailability).values({ userId: data.userId }).onConflictDoNothing());
  await setMaxLiveChatsTx(ctx.actor, data.userId, data.max);
}

/** Доступность сотрудников и их загрузка: раздел "Чаты" и карточка сотрудника. */
export function listAvailability(ctx: Pick<StaffContext, 'actor'>): Promise<AvailabilityRow[]> {
  return withActor(ctx.actor, (tx) => availabilityRowsTx(tx));
}

/** Назначить живой чат сотруднику на линии. Справочник сотрудников читается свежим: смена роли действует сразу. */
export async function assignLiveChat(actor: SystemActor, ticketId: string, now: Date = new Date()): Promise<LiveAssignResult> {
  requireSystem(actor);
  const roster = await staffRoster();
  return withActor(actor, (tx) => assignLiveChatTx(tx, ticketId, roster, now));
}

/** То же, но сбой назначения только пишется в журнал работы: передача и ответ уже зафиксированы, ждущий чат подберёт chat.tick. */
export async function tryAssignLiveChat(actor: SystemActor, ticketId: string, now: Date = new Date()): Promise<void> {
  try {
    await assignLiveChat(actor, ticketId, now);
  } catch (error) {
    console.error(`Чат ${ticketId} не назначен: ${error instanceof Error ? error.message : 'ошибка'}`);
  }
}

/**
 * Ждущие живые чаты по очереди создания, каждый своей транзакцией. Чат линии без свободного сотрудника не держит чаты
 * других линий (проверка C3, находка 2); сбой одного чата не останавливает остальные. Возвращает число назначенных.
 */
export async function distributeWaitingChats(actor: SystemActor, now: Date = new Date(), limit = 50): Promise<number> {
  requireSystem(actor);
  const roster = await staffRoster();
  const waiting = await withActor(actor, (tx) => waitingLiveChatsTx(tx, limit));
  let assigned = 0;
  for (const ticketId of waiting) {
    try {
      const result = await withActor(actor, (tx) => assignLiveChatTx(tx, ticketId, roster, now));
      if ('assignedTo' in result) assigned += 1;
    } catch (error) {
      console.error(`Чат ${ticketId} не назначен: ${error instanceof Error ? error.message : 'ошибка'}`);
    }
  }
  return assigned;
}

/** Чат вернулся в живой режим: недоступный исполнитель снимается, чат распределяется заново (решение 8). */
export async function recheckLiveAssignee(actor: SystemActor, ticketId: string, now: Date = new Date()): Promise<void> {
  requireSystem(actor);
  try {
    const released = await withActor(actor, (tx) => releaseUnavailableAssigneeTx(tx, ticketId, now));
    if (released) await tryAssignLiveChat(actor, ticketId, now);
  } catch (error) {
    console.error(`Исполнитель чата ${ticketId} не перепроверен: ${error instanceof Error ? error.message : 'ошибка'}`);
  }
}

/**
 * Задача chat.tick раз в минуту (часть 1): "Не на линии" тем, у кого 10 минут нет рабочего места или кого нет в
 * справочнике сотрудников с ролью чата, затем распределение ждущих чатов.
 */
export async function availabilityTick(actor: SystemActor, now: Date = new Date()): Promise<{ offline: number; assigned: number }> {
  requireSystem(actor);
  const roster = await staffRoster();
  const live = roster.filter((m) => canGoLive(m.role)).map((m) => m.userId);
  const left = await withActor(actor, async (tx) => {
    const stale = await offlineStaleTx(tx, now);
    const missing = await offlineMissingTx(tx, live);
    return { stale, missing };
  });
  const offline = left.stale.length;
  // Живые чаты ушедших не остаются за ними: клиент в чате ждёт сейчас (проверка 07.12.2026). Сбой не обрывает шаг.
  await releaseLiveChatsOf(actor, [...left.stale, ...left.missing], now).catch(logFailure('chat.release_failed', 0));
  // Чаты, оставшиеся за тем, кто уже не на линии: прежнее освобождение сорвалось (HDT2, К14).
  const orphans = await withActor(actor, (tx) => liveChatsOfAbsentTx(tx));
  for (const ticketId of orphans) await recheckLiveAssignee(actor, ticketId, now);
  const assigned = await distributeWaitingChats(actor, now);
  return { offline, assigned };
}

export { AVAILABILITY_STATUSES, LIVE_CHAT_ROLES, MAX_LIVE_CHATS_DEFAULT, MAX_LIVE_CHATS_LIMIT } from '../pref';
