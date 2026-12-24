import 'server-only';
import { searchText } from '@/db/search';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { type ClientActor, type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { contacts, deleteInBatches, writeAudit } from '@/modules/hdc/api';
import { HdnError } from '../error';
import { type NotificationKind, notificationPrefs, notifications, type PrefKind } from '../schema';
import { getTelegramBot } from '../telegram';

// Модуль hdn, слой core: уведомления в портале (FR-NT-03, решение 5 вехи M4) и каналы уведомлений (FR-NT-04,
// FR-NT-14; решения 3 и 4 вехи M4b).

export type PersonActor = ClientActor | StaffActor;

/** Прочитанные уведомления живут 90 дней, затем их удаляет ночная очистка (решение 5). */
export const READ_NOTIFICATION_DAYS = 90;
const PAGE = 50;
const DAY_MS = 86_400_000;

export type NotificationRow = {
  notificationId: string;
  kind: NotificationKind;
  ticketNumber: number | null;
  /** Обращение уведомления: свёртка однотипных в списке и отметка всех уведомлений обращения (план HDN1, часть В). */
  ticketId: string | null;
  payload: Record<string, string | number>;
  readOn: Date | null;
  createdOn: Date;
};

/**
 * Ставит уведомление в транзакции действия. Идентификатор задаёт приложение: клиент, который уведомляет
 * исполнителя, строку не читает. Организация берётся из обращения.
 */
export async function notifyTx(
  tx: Tx,
  n: { userId: string; kind: NotificationKind; payload: Record<string, string | number>; /** Сразу прочитано: запись о собственном действии. */ read?: boolean } & ({ ticketId: string; orgId: string } | { ticketId?: undefined; orgId?: undefined }),
): Promise<void> {
  // Организацию обращения передаёт вызывающий: таблица обращений принадлежит другому модулю, и читать её отсюда
  // нельзя (аудит 23.11.2026, находка A2). Подделать организацию нельзя: политика вставки сверяет её с обращением.
  const notificationId = randomUUID();
  await tx.insert(notifications).values({ notificationId, userId: n.userId, kind: n.kind, ticketId: n.ticketId ?? null, orgId: n.ticketId ? n.orgId : null, payload: n.payload });
  // Запись о собственном действии сразу прочитана (решение 0165). Политика вставки прочитанных строк не принимает,
  // а отметку прочтения по политике ставит только адресат: здесь адресат и есть актор транзакции.
  if (n.read) await tx.update(notifications).set({ readOn: new Date() }).where(eq(notifications.notificationId, notificationId));
}

/** Отправлено ли уже напоминание о праздниках этого года: его ставит ежемесячная проверка календаря (FR-SLA-12). */
export async function holidaysReminderSentTx(tx: Tx, year: number): Promise<boolean> {
  const rows = await tx
    .select({ id: notifications.notificationId })
    .from(notifications)
    .where(and(eq(notifications.kind, 'holidays_reminder'), sql`${notifications.payload} ->> 'year' = ${String(year)}`))
    .limit(1);
  return rows.length > 0;
}

/**
 * Получил ли кто-то из адресатов уведомление этого вида с этим значением поля payload позже момента since (null:
 * когда-либо). Нужен уведомлению "один раз за сбой" (решение 0580, п. 10): сбой закрывает успех, а не повтор доставок.
 * Отбор по адресатам идёт по индексу hdn_notifications_i1.
 */
export async function noticeSentSinceTx(
  tx: Tx,
  n: { userIds: readonly string[]; kind: NotificationKind; key: string; value: string; since: Date | null },
): Promise<boolean> {
  if (n.userIds.length === 0) return false;
  const rows = await tx
    .select({ id: notifications.notificationId })
    .from(notifications)
    .where(
      and(
        inArray(notifications.userId, [...n.userIds]),
        eq(notifications.kind, n.kind),
        sql`${notifications.payload} ->> ${n.key} = ${n.value}`,
        n.since ? sql`${notifications.createdOn} > ${n.since}` : undefined,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function unreadCountTx(actor: PersonActor): Promise<number> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, actor.userId), isNull(notifications.readOn))),
  );
  return rows[0]?.n ?? 0;
}

/**
 * Непрочитанные ответы по обращениям для превью у кнопки виджета (план GAP1, CR-2; решение 0521): число обращений с
 * непрочитанным уведомлением ticket_reply и номер обращения самого свежего из них. Только свои уведомления актора.
 */
export async function unreadTicketRepliesTx(actor: PersonActor): Promise<{ tickets: number; latest: number | null }> {
  return withActor(actor, async (tx) => {
    const mine = and(eq(notifications.userId, actor.userId), isNull(notifications.readOn), eq(notifications.kind, 'ticket_reply'), isNotNull(notifications.ticketId));
    const [count] = await tx.select({ n: sql<number>`count(distinct ${notifications.ticketId})::int` }).from(notifications).where(mine);
    const [last] = await tx.select({ payload: notifications.payload }).from(notifications).where(mine).orderBy(desc(notifications.createdOn), desc(notifications.notificationId)).limit(1);
    const number = last?.payload.number;
    return { tickets: count?.n ?? 0, latest: typeof number === 'number' && Number.isSafeInteger(number) && number > 0 ? number : null };
  });
}

/** Число непрочитанных человека для события push в приложении Smartup (план MOB1): читает система при отправке. */
export async function unreadCountOfTx(actor: SystemActor, userId: string): Promise<number> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readOn))),
  );
  return rows[0]?.n ?? 0;
}

/**
 * Страница уведомлений. before: идентификатор последней показанной строки (следующая страница начинается сразу за
 * ней, строки с одинаковым временем не теряются; M4, мелкое 10) или время, как в прежних ссылках.
 */
// unread: только непрочитанные, отбор "Непрочитанные" на странице уведомлений (U2-6, решение 0389).
export async function listNotificationsTx(
  actor: PersonActor,
  before: Date | { afterId: string } | null,
  unread = false,
  q?: string,
): Promise<NotificationRow[]> {
  const cursor =
    before === null
      ? undefined
      : before instanceof Date
        ? lt(notifications.createdOn, before)
        : sql`(${notifications.createdOn}, ${notifications.notificationId}) < (select c.created_on, c.notification_id from hdn_notifications c where c.notification_id = ${before.afterId}::uuid and c.user_id = ${actor.userId}::uuid)`;
  const rows = await withActor(actor, (tx) =>
    tx
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, actor.userId), cursor, q ? searchText(sql`concat_ws(' ', ${notifications.kind}, 'SUP-' || (${notifications.payload}->>'number'),
        ${notifications.payload}->>'title', ${notifications.payload}->>'name', ${notifications.payload}->>'rule',
        ${notifications.payload}->>'reason', ${notifications.payload}->>'idea')`,q) : undefined, unread ? isNull(notifications.readOn) : undefined))
      .orderBy(desc(notifications.createdOn), desc(notifications.notificationId))
      .limit(PAGE),
  );
  return rows.map(rowOf);
}

function rowOf(r: typeof notifications.$inferSelect): NotificationRow {
  return {
    notificationId: r.notificationId,
    kind: r.kind,
    ticketNumber: typeof r.payload.number === 'number' ? r.payload.number : null,
    ticketId: r.ticketId,
    payload: r.payload,
    readOn: r.readOn,
    createdOn: r.createdOn,
  };
}

export async function markReadTx(actor: PersonActor, ids: string[] | 'all'): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .update(notifications)
      .set({ readOn: sql`now()` })
      .where(and(eq(notifications.userId, actor.userId), isNull(notifications.readOn), ids === 'all' ? undefined : inArray(notifications.notificationId, ids))),
  );
}

/**
 * Обращение открыто (приложение Smartup, план MOB1; страница обращения в портале и на рабочем месте, план HDN1,
 * часть Б): свои непрочитанные уведомления о нём становятся прочитанными. Отбор по ticket_id с индексом, а не по номеру
 * в payload (К3): номер есть не у всех видов. Идентификатор даёт модуль обращений после проверки доступа.
 */
export async function markTicketNoticesReadTx(actor: PersonActor, ticketId: string): Promise<number> {
  return withActor(actor, async (tx) => (await markTicketIn(tx, actor.userId, ticketId)).length);
}

function markTicketIn(tx: Tx, userId: string, ticketId: string) {
  return tx
    .update(notifications)
    .set({ readOn: sql`now()` })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readOn), eq(notifications.ticketId, ticketId)))
    .returning({ notificationId: notifications.notificationId });
}

/** Открыть уведомление: отметка прочтения и данные для перехода. Чужое или несуществующее: null. */
export async function openNotificationTx(actor: PersonActor, id: string): Promise<NotificationRow | null> {
  return withActor(actor, async (tx) => {
    const row = (await tx.select().from(notifications).where(and(eq(notifications.notificationId, id), eq(notifications.userId, actor.userId))).limit(1))[0];
    if (!row) return null;
    if (!row.readOn) await tx.update(notifications).set({ readOn: sql`now()` }).where(eq(notifications.notificationId, id));
    // Переход ведёт на обращение: остальные его уведомления тоже прочитаны (свёртка в списке, план HDN1, часть В).
    if (row.ticketId) await markTicketIn(tx, actor.userId, row.ticketId);
    return rowOf(row);
  });
}

/** Ночная очистка пачками (решение 0516): прочитанные старше 90 дней. */
export async function cleanupNotificationsTx(actor: SystemActor, now: Date): Promise<number> {
  const before = new Date(now.getTime() - READ_NOTIFICATION_DAYS * DAY_MS);
  return deleteInBatches(actor, { table: notifications, id: notifications.notificationId, where: and(isNotNull(notifications.readOn), lt(notifications.readOn, before)) });
}

/** Разрешено ли письмо этого вида. Нет строки настройки: разрешено (FR-NT-04). */
export async function emailAllowed(tx: Tx, userId: string, pref: PrefKind): Promise<boolean> {
  const row = (
    await tx
      .select({ enabled: notificationPrefs.emailEnabled })
      .from(notificationPrefs)
      .where(and(eq(notificationPrefs.userId, userId), eq(notificationPrefs.kind, pref)))
      .limit(1)
  )[0];
  return row?.enabled ?? true;
}

/** app: событие push в приложении Smartup через сервер Smartup (план MOB1); дополнительный канал, письмо не заменяет. */
export type Channels = { email: boolean; telegram: boolean; whatsapp: boolean; app: boolean };

// WhatsApp (веха C5, CH-35): согласие клиента, по умолчанию нет; прежние формы поле не присылают.
// Приложение Smartup (план MOB1): по умолчанию включено; прежние формы поле не присылают.
const channel = z.object({ email: z.boolean(), telegram: z.boolean(), whatsapp: z.boolean().default(false), app: z.boolean().default(true) }).strict();
// Клиент: о своих обращениях и об обращениях коллег, почта и Telegram (решение 3 вехи M4b). Портал всегда.
const clientPrefs = z.object({ own: channel, watched: channel }).strict();
const staffPrefs = z.object({ staffMention: z.boolean(), staffBreach: z.boolean() }).strict();
export type ClientPrefs = z.infer<typeof clientPrefs>;
export type StaffPrefs = z.infer<typeof staffPrefs>;
// Письма об идеях сохраняются той же формой, что каналы (план HDN1, часть Г): поле необязательное, прежние вызовы без него.
const clientPrefsInput = clientPrefs.extend({ ideas: z.boolean().optional() }).strict();
const staffPrefsInput = staffPrefs.extend({ ideas: z.boolean().optional() }).strict();

async function prefChannels(tx: Tx, userId: string, kind: PrefKind): Promise<Channels> {
  const row = (
    await tx
      .select({ email: notificationPrefs.emailEnabled, telegram: notificationPrefs.telegramEnabled, whatsapp: notificationPrefs.whatsappEnabled, app: notificationPrefs.appEnabled })
      .from(notificationPrefs)
      .where(and(eq(notificationPrefs.userId, userId), eq(notificationPrefs.kind, kind)))
      .limit(1)
  )[0];
  return row ?? { email: true, telegram: true, whatsapp: false, app: true };
}

/** Согласие клиента на сообщения о своих обращениях в WhatsApp (веха C5, CH-35): в транзакции вызывающего. */
export async function whatsappConsentTx(tx: Tx, userId: string): Promise<boolean> {
  return (await prefChannels(tx, userId, 'own_tickets')).whatsapp;
}

/** Действует ли Telegram у пользователя: бот портала включён, привязка есть и бот не заблокирован. */
async function telegramActive(userId: string): Promise<boolean> {
  return getTelegramBot().enabled && (await contacts().telegramLinked(userId));
}

/**
 * Куда уведомлять клиента о событии обращения (решения 3 и 4 вехи M4b). Telegram только при действующей
 * привязке. О своих обращениях хотя бы один внешний канал: если Telegram не действует, письмо идёт, даже когда
 * почта выключена в настройке (отвязал Telegram или заблокировал бота).
 */
export async function channelsFor(tx: Tx, userId: string, scope: 'own' | 'watched', orgId?: string): Promise<Channels> {
  const pref = await prefChannels(tx, userId, scope === 'own' ? 'own_tickets' : 'watched_tickets');
  const telegram = pref.telegram && (await telegramActive(userId));
  const whatsapp = pref.whatsapp && (await contacts().whatsappLinkedManyInTx(tx, [userId])).has(userId);
  const app = pref.app && orgId !== undefined && (await contacts().appPushLinkedMany([userId], orgId)).has(userId);
  return { email: pref.email || (scope === 'own' && !telegram), telegram, whatsapp, app };
}

/**
 * Каналы сразу нескольких получателей события (аудит 23.11.2026, находка A4): настройки одним запросом, действие
 * Telegram одним запросом. Правила те же, что у channelsFor. own: пользователь, для которого обращение своё.
 */
export async function channelsForMany(tx: Tx, userIds: string[], own: string | null, orgId?: string): Promise<Map<string, Channels>> {
  const result = new Map<string, Channels>();
  if (userIds.length === 0) return result;
  const rows = await tx
    .select({ userId: notificationPrefs.userId, kind: notificationPrefs.kind, email: notificationPrefs.emailEnabled, telegram: notificationPrefs.telegramEnabled, whatsapp: notificationPrefs.whatsappEnabled, app: notificationPrefs.appEnabled })
    .from(notificationPrefs)
    .where(and(inArray(notificationPrefs.userId, userIds), inArray(notificationPrefs.kind, ['own_tickets', 'watched_tickets'])));
  const linked = getTelegramBot().enabled ? await contacts().telegramLinkedMany(userIds) : new Set<string>();
  // Привязка WhatsApp читается, только если кто-то из получателей дал согласие (обычно никто: лишнего запроса нет).
  const waLinked = rows.some((row) => row.whatsapp) ? await contacts().whatsappLinkedManyInTx(tx, userIds.filter((id) => rows.some((row) => row.userId === id && row.whatsapp))) : new Set<string>();
  // Приложение Smartup (план MOB1): учётная запись на сервере организации с настроенным push, одним запросом.
  const appLinked = orgId === undefined ? new Set<string>() : await contacts().appPushLinkedMany(userIds, orgId);
  for (const userId of userIds) {
    const scope = userId === own ? 'own' : 'watched';
    const pref = rows.find((row) => row.userId === userId && row.kind === (scope === 'own' ? 'own_tickets' : 'watched_tickets')) ?? { email: true, telegram: true, whatsapp: false, app: true };
    const telegram = pref.telegram && linked.has(userId);
    result.set(userId, { email: pref.email || (scope === 'own' && !telegram), telegram, whatsapp: pref.whatsapp && waLinked.has(userId), app: pref.app && appLinked.has(userId) });
  }
  return result;
}

const STAFF_KIND = { staffMention: 'staff_mention', staffBreach: 'staff_breach' } as const;

async function readPrefsIn(tx: Tx, actor: PersonActor): Promise<ClientPrefs | StaffPrefs> {
  if (actor.type === 'client') {
    return { own: await prefChannels(tx, actor.userId, 'own_tickets'), watched: await prefChannels(tx, actor.userId, 'watched_tickets') };
  }
  return { staffMention: (await prefChannels(tx, actor.userId, 'staff_mention')).email, staffBreach: (await prefChannels(tx, actor.userId, 'staff_breach')).email };
}

async function upsertPref(tx: Tx, userId: string, kind: PrefKind, value: Channels | boolean): Promise<void> {
  const set = typeof value === 'boolean' ? { emailEnabled: value } : { emailEnabled: value.email, telegramEnabled: value.telegram, whatsappEnabled: value.whatsapp, appEnabled: value.app };
  await tx
    .insert(notificationPrefs)
    .values({ userId, kind, ...set })
    .onConflictDoUpdate({ target: [notificationPrefs.userId, notificationPrefs.kind], set });
}

/**
 * Сохранить свои настройки. Клиент выключает почту о своих обращениях, только если Telegram включён и действует
 * (решение 3 вехи M4b). Изменение пишется в журнал аудита без идентификатора Telegram.
 */
export async function savePrefsTx(actor: PersonActor, input: unknown): Promise<void> {
  const parsed = actor.type === 'client' ? clientPrefsInput.safeParse(input) : staffPrefsInput.safeParse(input);
  if (!parsed.success) throw new HdnError('invalid_input');
  const { ideas, ...values } = parsed.data;
  if ('own' in values && !values.own.email && !(values.own.telegram && (await telegramActive(actor.userId)))) throw new HdnError('invalid_input');
  await withActor(actor, async (tx) => {
    const before = await readPrefsIn(tx, actor);
    const ideasBefore = ideas === undefined ? undefined : (await prefChannels(tx, actor.userId, 'ideas')).email;
    const ideasChanged = ideas !== undefined && ideas !== ideasBefore;
    if (ideasChanged) await upsertPref(tx, actor.userId, 'ideas', ideas);
    const channelsChanged = JSON.stringify(before) !== JSON.stringify(values);
    if (!channelsChanged && !ideasChanged) return;
    // Изменились только письма об идеях: каналы не переписываются.
    if (channelsChanged && 'own' in values) {
      await upsertPref(tx, actor.userId, 'own_tickets', values.own);
      await upsertPref(tx, actor.userId, 'watched_tickets', values.watched);
    } else if (channelsChanged && 'staffMention' in values) {
      for (const key of ['staffMention', 'staffBreach'] as const) await upsertPref(tx, actor.userId, STAFF_KIND[key], values[key]);
    }
    // Было и стало по каждой изменённой строке (план HDN1, К4), как в журнале других настроек после HDC1.
    const diff = Object.fromEntries(
      Object.entries(values)
        .filter(([key, value]) => JSON.stringify((before as Record<string, unknown>)[key]) !== JSON.stringify(value))
        .map(([key, value]) => [key, { from: (before as Record<string, unknown>)[key], to: value }]),
    );
    if (ideasChanged) diff.ideas = { from: ideasBefore, to: ideas };
    await writeAudit(tx, { action: 'notify.channels_changed', objectType: 'user', objectId: actor.userId, diff });
  });
}

export async function readPrefsTx(actor: PersonActor): Promise<ClientPrefs | StaffPrefs> {
  return withActor(actor, (tx) => readPrefsIn(tx, actor));
}

/** Письма об идеях (план M7, задача 8, FR-NT-04): у клиентов и сотрудников, отключаются всегда. Нет строки: включены. */
export async function readIdeaMailPrefTx(actor: PersonActor): Promise<{ email: boolean }> {
  return withActor(actor, async (tx) => ({ email: (await prefChannels(tx, actor.userId, 'ideas')).email }));
}

export async function saveIdeaMailPrefTx(actor: PersonActor, input: unknown): Promise<void> {
  const parsed = z.object({ email: z.boolean() }).strict().safeParse(input);
  if (!parsed.success) throw new HdnError('invalid_input');
  await withActor(actor, async (tx) => {
    if ((await prefChannels(tx, actor.userId, 'ideas')).email === parsed.data.email) return;
    await upsertPref(tx, actor.userId, 'ideas', parsed.data.email);
    await writeAudit(tx, { action: 'notify.channels_changed', objectType: 'user', objectId: actor.userId, diff: { ideas: { from: !parsed.data.email, to: parsed.data.email } } });
  });
}
