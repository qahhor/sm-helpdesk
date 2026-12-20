import 'server-only';
import type { Tx } from '@/db/client';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { calls, channelThreads } from '../schema';

// Модуль hdh, слой core: звонки и группы для карточки клиента и вкладки "Все каналы" (веха C7, CH-07, CH-52; план C7,
// решения 10-12). Читает сотрудник под своим актором; кому показывать звонки, решает слой api (роли линии). Поиск
// идёт по индексам миграции 0286 (пользователь и организация звонка) и по индексу номера hdh_calls_i3.

const callColumns = {
  callId: calls.callId,
  direction: calls.direction,
  clientNumber: calls.clientNumber,
  identityCheckedOn: calls.identityCheckedOn,
  status: calls.status,
  outcome: calls.outcome,
  startedOn: calls.startedOn,
  durationS: calls.durationS,
  ticketId: calls.ticketId,
  userId: calls.userId,
};

export type HistoryCallRow = { [K in keyof typeof callColumns]: (typeof calls.$inferSelect)[K] };

/** Звонки без подсказки о человеке с номеров, которые известны как его (гость неизвестного номера). */
const ofNumbers = (numbers: string[]) => (numbers.length > 0 ? and(isNull(calls.userId), inArray(calls.clientNumber, numbers)) : undefined);

/** Последние звонки человека: по подсказке номера (user_id) и с его номеров гостя. Свежие первыми. */
export async function callsOfUserTx(actor: StaffActor, input: { orgId: string | null; userId: string; numbers: string[]; limit: number }): Promise<HistoryCallRow[]> {
  return withActor(actor, (tx) =>
    tx
      .select(callColumns)
      .from(calls)
      .where(and(
        input.orgId ? eq(calls.orgId, input.orgId) : isNull(calls.orgId),
        or(eq(calls.userId, input.userId), ofNumbers(input.numbers)),
      ))
      .orderBy(desc(calls.startedOn), desc(calls.callId))
      .limit(input.limit),
  );
}

/** Последние звонки участников организации (org_id звонка: организация человека, чей номер совпал). */
export async function callsOfOrgTx(actor: StaffActor, input: { orgId: string; limit: number; before?: { at:Date;callId:string|null } }): Promise<HistoryCallRow[]> {
  const at=sql`date_trunc('milliseconds', ${calls.startedOn})`;
  const before=input.before;
  const older=before && (before.callId
    ? sql`(${at}, ${calls.callId}) < (${before.at.toISOString()}::timestamptz, ${before.callId}::uuid)`
    : sql`${at} <= ${before.at.toISOString()}::timestamptz`);
  return withActor(actor, (tx) => tx.select(callColumns).from(calls).where(and(eq(calls.orgId, input.orgId),older))
    .orderBy(desc(at),desc(calls.callId)).limit(input.limit));
}

export type OrgGroupRow = { threadId: string; title: string | null; status: string; lastInboundOn: Date | null };

/** Группы, привязанные к организации (CH-24): название, состояние, когда писали последний раз. */
export async function groupsOfOrgTx(actor: StaffActor, orgId: string): Promise<OrgGroupRow[]> {
  return withActor(actor, (tx) => groupsOfOrgInTx(tx, orgId));
}

export async function groupsOfOrgInTx(tx: Tx, orgId: string): Promise<OrgGroupRow[]> {
  const rows = await tx
    .select({ threadId: channelThreads.threadId, settings: channelThreads.settings, status: channelThreads.status, lastInboundOn: channelThreads.lastInboundOn })
    .from(channelThreads)
    .where(and(eq(channelThreads.kind, 'group'), eq(channelThreads.orgId, orgId)))
    .orderBy(desc(channelThreads.createdOn))
    .limit(50);
  return rows.map((r) => ({ threadId: r.threadId, title: typeof r.settings.title === 'string' ? r.settings.title : null, status: r.status, lastInboundOn: r.lastInboundOn }));
}

/**
 * Гость слит с пользователем (план C7, решение 12): его звонки переходят пользователю. Звонки с подсказкой на гостя и
 * звонки без подсказки с номеров гостя получают пользователя и его организацию. Это по-прежнему подсказка: личность
 * номер не подтверждает (C-T4). Повтор ничего не меняет. Итог: сколько звонков перешло.
 */
export async function moveGuestCallsTx(system: SystemActor, input: { guestUserId: string; userId: string; orgId: string | null; numbers: string[] }): Promise<number> {
  const moved = await withActor(system, (tx) =>
    tx
      .update(calls)
      .set({ userId: input.userId, orgId: input.orgId })
      .where(or(eq(calls.userId, input.guestUserId), ofNumbers(input.numbers)))
      .returning({ callId: calls.callId }),
  );
  return moved.length;
}
