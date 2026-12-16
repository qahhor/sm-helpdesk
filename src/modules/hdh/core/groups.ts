import 'server-only';
import { and, count, desc, eq, gte, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { enqueueThreadTx, wakeOutbox } from '@/modules/hdn/api/outbox';
import type { Locale } from '@/i18n/locales';
import { CHANNEL_OF_KIND, MESSAGING_KINDS, type MessagingKind } from '../pref';
import { channelAccounts, channelThreads, ticketChannelLinks } from '../schema';

// Модуль hdh, слой core: группы проектов на экране каналов (веха C2; CH-24, C-T5, C-I9; план C2, решения 2 и 8).
// Привязку к организации, отвязку и язык бота меняют care и admin под своим актором (политика
// hdh_threads_care_update); журнал аудита в той же транзакции; бот объявляет изменение в группе.

const isMessaging = (kind: string): kind is MessagingKind => (MESSAGING_KINDS as readonly string[]).includes(kind);

export type GroupRow = { threadId: string; title: string | null; orgId: string | null; lang: Locale; status: string; botAdmin: boolean; tickets30d: number };

const langOf = (settings: Record<string, unknown>): Locale => (settings.lang === 'uz' || settings.lang === 'en' ? settings.lang : 'ru');

/** Группы, где есть бот: название, организация, язык, обращений за 30 дней. Сначала действующие и непривязанные. */
export async function listGroupsTx(actor: StaffActor, now: Date): Promise<GroupRow[]> {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  return withActor(actor, async (tx) => {
    const rows = await tx
      .select({ threadId: channelThreads.threadId, settings: channelThreads.settings, orgId: channelThreads.orgId, status: channelThreads.status })
      .from(channelThreads)
      .where(eq(channelThreads.kind, 'group'))
      .orderBy(desc(sql`${channelThreads.status} = 'active'`), desc(sql`${channelThreads.orgId} is null`), desc(channelThreads.createdOn))
      .limit(200);
    if (rows.length === 0) return [];
    const counts = await tx
      .select({ threadId: ticketChannelLinks.threadId, n: count() })
      .from(ticketChannelLinks)
      .innerJoin(channelThreads, eq(channelThreads.threadId, ticketChannelLinks.threadId))
      .where(and(eq(channelThreads.kind, 'group'), gte(ticketChannelLinks.createdOn, since)))
      .groupBy(ticketChannelLinks.threadId);
    const byThread = new Map(counts.map((c) => [c.threadId, Number(c.n)]));
    return rows.map((r) => ({
      threadId: r.threadId,
      title: typeof r.settings.title === 'string' ? r.settings.title : null,
      orgId: r.orgId,
      lang: langOf(r.settings),
      status: r.status,
      botAdmin: r.settings.botAdmin === true,
      tickets30d: byThread.get(r.threadId) ?? 0,
    }));
  });
}

type GroupThread = { threadId: string; orgId: string | null; kind: string; accountKind: string; settings: Record<string, unknown> };

/**
 * Привязка группы к организации (CH-24, C-T5) или отвязка (orgId null). Возвращает false, если группы нет или она
 * закрыта. orgName: название для сообщения бота в группе. Отвязка снимает связи обращений группы (их правит система).
 */
export async function setGroupOrgTx(actor: StaffActor, system: SystemActor, input: { threadId: string; orgId: string | null; orgName: string | null }): Promise<boolean> {
  const changed = await withActor(actor, async (tx) => {
    const thread = (
      await tx
        .select({ threadId: channelThreads.threadId, orgId: channelThreads.orgId, kind: channelThreads.kind, accountKind: channelAccounts.kind, settings: channelThreads.settings, status: channelThreads.status })
        .from(channelThreads)
        .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
        .where(and(eq(channelThreads.threadId, input.threadId), eq(channelThreads.kind, 'group')))
        .limit(1)
        .for('update', { of: channelThreads })
    )[0] as (GroupThread & { status: string }) | undefined;
    // Привязать можно только группу, где бот есть; отвязать при любом состоянии (проверка C2).
    if (!thread || !isMessaging(thread.accountKind) || thread.orgId === input.orgId || (input.orgId && thread.status !== 'active')) return false;
    // Отметка linksStale: связи прежних обращений ещё не сняты (HDH1, Б11). Снимает их система следующим шагом или
    // минутный обход, если процесс упал между шагами.
    await tx
      .update(channelThreads)
      .set({ orgId: input.orgId, linkedBy: input.orgId ? actor.userId : null, settings: sql`${channelThreads.settings} || '{"linksStale": true}'::jsonb` })
      .where(eq(channelThreads.threadId, thread.threadId));
    await writeAudit(tx, {
      action: input.orgId ? 'channel.group_linked' : 'channel.group_unlinked',
      objectType: 'channel_thread',
      objectId: thread.threadId,
      ...(input.orgId ? { orgId: input.orgId } : thread.orgId ? { orgId: thread.orgId } : {}),
      diff: { from: thread.orgId, to: input.orgId },
    });
    if (thread.status === 'active')
      await enqueueThreadTx(tx, {
        channel: CHANNEL_OF_KIND[thread.accountKind],
        threadId: thread.threadId,
        template: 'channel_notice',
        payload: input.orgId ? { notice: 'group_linked', org: input.orgName ?? '' } : { notice: 'group_unlinked' },
        locale: langOf(thread.settings),
      });
    return true;
  });
  if (!changed) return false;
  await finishGroupMoveTx(system, input.threadId);
  await wakeOutbox();
  return true;
}

/**
 * Второй шаг смены организации группы (HDH1, Б11; решение 0600): обращения прежней организации больше не получают
 * сообщений из группы и не пишут в неё. Связи меняет только система, поэтому это отдельная транзакция; она же снимает
 * отметку linksStale.
 */
async function finishGroupMoveTx(system: SystemActor, threadId: string): Promise<void> {
  await withActor(system, async (tx) => {
    // audit-exempt: смену организации группы журнал уже записал первым шагом (channel.group_linked или group_unlinked)
    await tx.update(ticketChannelLinks).set({ isActive: false }).where(and(eq(ticketChannelLinks.threadId, threadId), eq(ticketChannelLinks.isActive, true)));
    await tx.update(channelThreads).set({ settings: sql`${channelThreads.settings} - 'linksStale'` }).where(eq(channelThreads.threadId, threadId));
  });
}

/** Минутный обход (HDH1, Б11): группы с отметкой linksStale, у которых второй шаг смены организации не дошёл. */
export async function finishGroupMoves(system: SystemActor): Promise<number> {
  const rows = await withActor(system, (tx) =>
    tx
      .select({ threadId: channelThreads.threadId })
      .from(channelThreads)
      .where(and(eq(channelThreads.kind, 'group'), sql`${channelThreads.settings} ? 'linksStale'`))
      .limit(100),
  );
  for (const row of rows) await finishGroupMoveTx(system, row.threadId);
  return rows.length;
}

/**
 * Группа для проверки перед привязкой (веха CA, CH-55): идентификатор чата в Telegram, вид аккаунта, состояние и
 * пометка о правах администратора по последнему событию участия. Нет такой группы: null.
 */
export async function groupForBindTx(
  actor: StaffActor,
  threadId: string,
): Promise<{ externalId: string; accountId: string; accountKind: string; secretRef: string | null; status: string; botAdmin: boolean } | null> {
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({ externalId: channelThreads.externalId, accountId: channelAccounts.accountId, accountKind: channelAccounts.kind, secretRef: channelAccounts.secretRef, status: channelThreads.status, settings: channelThreads.settings })
      .from(channelThreads)
      .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelThreads.accountId))
      .where(and(eq(channelThreads.threadId, threadId), eq(channelThreads.kind, 'group')))
      .limit(1),
  );
  return row
    ? { externalId: row.externalId, accountId: row.accountId, accountKind: row.accountKind, secretRef: row.secretRef, status: row.status, botAdmin: row.settings.botAdmin === true }
    : null;
}

/**
 * Отказ привязать группу (веха CA, CH-55, решение 0312): у бота права администратора. Пометка botAdmin ставится по
 * ответу Telegram, запись в журнал аудита в той же транзакции. Привязка не меняется.
 */
export async function refuseGroupBindTx(actor: StaffActor, input: { threadId: string; orgId: string }): Promise<void> {
  await withActor(actor, async (tx) => {
    await tx
      .update(channelThreads)
      .set({ settings: sql`${channelThreads.settings} || '{"botAdmin": true}'::jsonb` })
      .where(and(eq(channelThreads.threadId, input.threadId), eq(channelThreads.kind, 'group')));
    await writeAudit(tx, { action: 'channel.group_refused', objectType: 'channel_thread', objectId: input.threadId, diff: { reason: 'bot_admin', orgId: input.orgId } });
  });
}

/** Действующие группы аккаунта бота для ежедневной проверки прав (веха CA, CH-55): не больше 1000. */
export async function activeGroupsTx(system: SystemActor, accountId: string): Promise<{ threadId: string; externalId: string; botAdmin: boolean }[]> {
  const rows = await withActor(system, (tx) =>
    tx
      .select({ threadId: channelThreads.threadId, externalId: channelThreads.externalId, settings: channelThreads.settings })
      .from(channelThreads)
      .where(and(eq(channelThreads.accountId, accountId), eq(channelThreads.kind, 'group'), eq(channelThreads.status, 'active')))
      .orderBy(channelThreads.createdOn)
      .limit(1000),
  );
  return rows.map((r) => ({ threadId: r.threadId, externalId: r.externalId, botAdmin: r.settings.botAdmin === true }));
}

/** Пометка о правах администратора по ответу Telegram (ежедневная проверка): меняются только изменившиеся группы. */
export async function setGroupBotAdminTx(system: SystemActor, changes: { threadId: string; botAdmin: boolean }[]): Promise<void> {
  if (changes.length === 0) return;
  await withActor(system, async (tx) => {
    for (const change of changes)
      await tx
        .update(channelThreads)
        .set({ settings: sql`${channelThreads.settings} || ${JSON.stringify({ botAdmin: change.botAdmin })}::jsonb` })
        .where(and(eq(channelThreads.threadId, change.threadId), eq(channelThreads.kind, 'group')));
  });
}

/** Язык бота в группе (план C2, решение 8). */
export async function setGroupLangTx(actor: StaffActor, input: { threadId: string; lang: Locale }): Promise<boolean> {
  return withActor(actor, async (tx) => {
    const done = await tx
      .update(channelThreads)
      .set({ settings: sql`${channelThreads.settings} || ${JSON.stringify({ lang: input.lang })}::jsonb` })
      .where(and(eq(channelThreads.threadId, input.threadId), eq(channelThreads.kind, 'group')))
      .returning({ threadId: channelThreads.threadId });
    if (done.length === 0) return false;
    await writeAudit(tx, { action: 'channel.group_changed', objectType: 'channel_thread', objectId: input.threadId, diff: { lang: input.lang } });
    return true;
  });
}

/**
 * Смена состояния группы системой (блокировка при отказе доставки, возврат по новому сообщению, закрытие после
 * удаления бота) пишет channel.group_changed в транзакции самой смены (аудит удобства 06.12.2026, А9; план UX7,
 * решение 2). Только привязанная к организации группа, как при переходе в супергруппу; у личного диалога своя запись
 * telegram.bot_blocked. Состояние не изменилось: записи нет.
 */
export async function groupChangeAuditTx(tx: Tx, thread: { threadId: string; kind: string; orgId: string | null; status: string }, to: string, reason: string): Promise<void> {
  if (thread.kind !== 'group' || !thread.orgId || thread.status === to) return;
  await writeAudit(tx, { action: 'channel.group_changed', objectType: 'channel_thread', objectId: thread.threadId, orgId: thread.orgId, diff: { from: thread.status, to, reason } });
}

export type GroupSummary = { linked: number; total: number; tickets: number };

/**
 * Сводная строка "Telegram: группы" в таблице каналов (ТЗ 19.14; план MR4, решение 0500): действующих групп всего,
 * из них привязанных к организации, и обращений из групп с начала месяца (since).
 */
export async function groupSummaryTx(actor: StaffActor, since: Date): Promise<GroupSummary> {
  return withActor(actor, async (tx) => {
    const [groups] = await tx
      .select({ total: sql<number>`count(*)::int`, linked: sql<number>`(count(*) filter (where ${channelThreads.orgId} is not null))::int` })
      .from(channelThreads)
      .where(and(eq(channelThreads.kind, 'group'), eq(channelThreads.status, 'active')));
    const [tickets] = await tx
      .select({ n: sql<number>`count(distinct ${ticketChannelLinks.ticketId})::int` })
      .from(ticketChannelLinks)
      .innerJoin(channelThreads, eq(channelThreads.threadId, ticketChannelLinks.threadId))
      .where(and(eq(channelThreads.kind, 'group'), gte(ticketChannelLinks.createdOn, since)));
    return { linked: groups?.linked ?? 0, total: groups?.total ?? 0, tickets: tickets?.n ?? 0 };
  });
}

/**
 * Действующие группы, где у бота права администратора (HDH1, М8; решение 0600): отдельный счёт по всем группам, а не
 * среди первых 200 строк списка.
 */
export async function adminGroupsCountTx(actor: StaffActor): Promise<number> {
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({ n: count() })
      .from(channelThreads)
      .where(and(eq(channelThreads.kind, 'group'), eq(channelThreads.status, 'active'), sql`${channelThreads.settings} ->> 'botAdmin' = 'true'`)),
  );
  return Number(row?.n ?? 0);
}
