import 'server-only';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import { enqueue } from '@/modules/hdc/api';
import { channelAccounts, channelInbound } from '../schema';

// Модуль hdh, слой core: запись входящего события один раз (CH-13). Отдельный лёгкий файл: его берут вебхук,
// переходный адрес и команда консоли hub telegram:poll, а сборка консоли не должна тянуть разбор событий с
// библиотекой входа (проверка C1).

/**
 * Записывает событие один раз (CH-13). null: такое событие аккаунта уже есть, повтор. Повтор события, которое ещё не
 * разобрано (задача не поставилась или истекла), ставит задачу снова: канал повторяет доставку, событие не теряется.
 * group: ключ диалога из inboundGroup, задачи одного диалога разбираются по одной и по порядку (HDH1, Б5).
 */
export async function insertInboundOnce(system: SystemActor, accountId: string, externalEventId: string, raw: unknown, occurredOn: Date | null, group: string | null = null): Promise<string | null> {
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
  if (queued) await enqueue('channel.inbound', { inboundId: queued }, group ? { group } : undefined);
  return id;
}

/** Группа задачи разбора: аккаунт и диалог (чат, звонок). Без диалога задача идёт без группы. */
export function inboundGroup(accountId: string, threadKey: string | null | undefined): string | null {
  return threadKey ? `${accountId}:${threadKey}` : null;
}
