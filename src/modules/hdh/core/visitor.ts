import 'server-only';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type SystemActor, withActor } from '@/db/with-actor';
import { env } from '@/env';
import { deleteInBatches, writeAudit } from '@/modules/hdc/api';
import { channelAccounts, visitorSessions } from '../schema';
import { VISITOR_KEEP_DAYS, VISITOR_SESSION_HOURS, VISITOR_SPAM_DAYS, VISITOR_TURNS_MAX, type VisitorTurn } from '../pref';

// Модуль hdh, слой core: сессии посетителя сайта в чате без входа (веха C4; ТЗ 19.9 "Сайт", 19.13, C-T9, C-T14; план
// C4, решения 2, 8, 10, 11; решение 0269). Таблица только для системы: токен посетителя проверяет этот файл, наружу
// уходит строка сессии без хеша токена. Токен 32 случайных байта, в базе sha256. Адрес посетителя хранится только как
// HMAC с ключом из ENCRYPTION_KEY (постоянный ключ: отметка "Спам" должна узнавать адрес 30 дней).

export const visitorTokenHash = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** HMAC сети адреса посетителя (ipBucket): предел частоты и отметка "Спам" без самого адреса. */
export function visitorIpHash(bucket: string): string {
  const key = createHmac('sha256', Buffer.from(env.ENCRYPTION_KEY, 'base64')).update('hdh:visitor-ip').digest();
  return createHmac('sha256', key).update(bucket).digest('hex');
}

export type VisitorSessionRow = {
  sessionId: string;
  name: string;
  phone: string;
  locale: 'ru' | 'uz' | 'en';
  page: string | null;
  turns: VisitorTurn[];
  guestUserId: string | null;
  ticketId: string | null;
  handedOffOn: Date | null;
  expiresOn: Date;
  /** HMAC сети адреса (не сам адрес): проверка отметки "Спам" при передаче. Наружу не отдаётся. */
  ipHash: string | null;
  /** Виджет (чат сайта), через который открыта сессия (план EXT1-3); null: основной чат сайта. */
  accountId: string | null;
};

const SELECT = {
  sessionId: visitorSessions.sessionId,
  name: visitorSessions.name,
  phone: visitorSessions.phone,
  locale: visitorSessions.locale,
  page: visitorSessions.page,
  turns: visitorSessions.turns,
  guestUserId: visitorSessions.guestUserId,
  ticketId: visitorSessions.ticketId,
  handedOffOn: visitorSessions.handedOffOn,
  expiresOn: visitorSessions.expiresOn,
  ipHash: visitorSessions.ipHash,
  accountId: visitorSessions.accountId,
};

const expiry = (now: Date) => new Date(now.getTime() + VISITOR_SESSION_HOURS * 3_600_000);

/**
 * Чат на сайте включён (CH-20, решение 10 плана C4). Сессия открыта через виджет с ключом (план EXT1-3): включён ли
 * этот чат сайта. Без виджета: основной аккаунт канала webchat_site (решение 0340).
 */
export async function siteChatActiveTx(actor: SystemActor, accountId: string | null = null): Promise<boolean> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ status: channelAccounts.status })
      .from(channelAccounts)
      .where(accountId ? and(eq(channelAccounts.kind, 'webchat_site'), eq(channelAccounts.accountId, accountId)) : eq(channelAccounts.kind, 'webchat_site'))
      .orderBy(desc(channelAccounts.isPrimary), asc(channelAccounts.createdOn))
      .limit(1),
  );
  return rows[0]?.status === 'active';
}

/** Основной чат сайта: его профиль берёт сессия, открытая без ключа виджета. */
export async function primarySiteChatTx(actor: SystemActor): Promise<string | null> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ accountId: channelAccounts.accountId })
      .from(channelAccounts)
      .where(eq(channelAccounts.kind, 'webchat_site'))
      .orderBy(desc(channelAccounts.isPrimary), asc(channelAccounts.createdOn))
      .limit(1),
  );
  return rows[0]?.accountId ?? null;
}

/** Название чата сайта для резюме сотруднику. */
export async function siteChatNameTx(actor: SystemActor, accountId: string): Promise<string | null> {
  const rows = await withActor(actor, (tx) => tx.select({ name: channelAccounts.name }).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1));
  return rows[0]?.name ?? null;
}

/** Адрес отмечен "Спам" за последние 30 дней: новая сессия не открывается (решение 8 плана C4). */
export async function ipBlockedTx(actor: SystemActor, ipHash: string, now: Date): Promise<boolean> {
  const border = new Date(now.getTime() - VISITOR_SPAM_DAYS * 86_400_000);
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ sessionId: visitorSessions.sessionId })
      .from(visitorSessions)
      .where(and(eq(visitorSessions.ipHash, ipHash), isNotNull(visitorSessions.spamOn), gt(visitorSessions.spamOn, border)))
      .limit(1),
  );
  return rows.length > 0;
}

/** Новая сессия: токен возвращается один раз, в базе только его sha256. */
export async function createSessionTx(
  actor: SystemActor,
  input: { name: string; phone: string; locale: 'ru' | 'uz' | 'en'; ipHash: string | null; page: string | null; accountId?: string | null },
  now: Date,
): Promise<{ token: string; sessionId: string }> {
  const token = randomBytes(32).toString('base64url');
  const [row] = await withActor(actor, (tx) =>
    tx
      .insert(visitorSessions)
      .values({ tokenHash: visitorTokenHash(token), name: input.name, phone: input.phone, locale: input.locale, ipHash: input.ipHash, page: input.page, accountId: input.accountId ?? null, expiresOn: expiry(now) })
      .returning({ sessionId: visitorSessions.sessionId }),
  );
  if (!row) throw new Error('hdh: сессия посетителя не создана');
  return { token, sessionId: row.sessionId };
}

/** Действующая сессия по токену. Неверный вид, чужой или истёкший токен: null, без различия причин. */
export async function sessionByTokenTx(actor: SystemActor, token: string, now: Date): Promise<VisitorSessionRow | null> {
  if (!TOKEN_SHAPE.test(token)) return null;
  const rows = await withActor(actor, (tx) =>
    tx
      .select(SELECT)
      .from(visitorSessions)
      .where(and(eq(visitorSessions.tokenHash, visitorTokenHash(token)), gt(visitorSessions.expiresOn, now)))
      .limit(1),
  );
  return rows[0] ?? null;
}

/**
 * Дописать реплики до передачи и продлить срок. Реплик больше предела или посетитель уже передан сотруднику: false,
 * ничего не пишется. Строка блокируется: одновременные вопросы одной сессии не теряют реплики друг друга.
 * Реплика посетителя с ключом, который уже есть в сессии (одновременный повтор, HDH1, Б12): ничего не пишется,
 * возвращается ответ бота на первый вопрос с этим ключом.
 */
export async function appendTurnsTx(actor: SystemActor, sessionId: string, turns: VisitorTurn[], now: Date): Promise<boolean | { repeated: Extract<VisitorTurn, { kind: 'bot' }> | null }> {
  return withActor(actor, async (tx) => {
    const [row] = await tx.select({ turns: visitorSessions.turns, handedOffOn: visitorSessions.handedOffOn }).from(visitorSessions).where(eq(visitorSessions.sessionId, sessionId)).for('update');
    if (!row) return false;
    const keys = new Set(turns.flatMap((t) => (t.kind === 'visitor' && t.key ? [t.key] : [])));
    const asked = keys.size > 0 ? row.turns.findIndex((t) => t.kind === 'visitor' && t.key !== undefined && keys.has(t.key)) : -1;
    if (asked >= 0) return { repeated: row.turns.slice(asked + 1).find((t): t is Extract<VisitorTurn, { kind: 'bot' }> => t.kind === 'bot') ?? null };
    if (row.handedOffOn || row.turns.length + turns.length > VISITOR_TURNS_MAX) return false;
    await tx
      .update(visitorSessions)
      .set({ turns: [...row.turns, ...turns], lastActiveOn: now, expiresOn: expiry(now) })
      .where(eq(visitorSessions.sessionId, sessionId));
    return true;
  });
}

/** Продлить срок после сообщения посетителя сотруднику (после передачи реплики не пишутся). */
export async function touchSessionTx(actor: SystemActor, sessionId: string, now: Date): Promise<void> {
  await withActor(actor, (tx) => tx.update(visitorSessions).set({ lastActiveOn: now, expiresOn: expiry(now) }).where(eq(visitorSessions.sessionId, sessionId)));
}

/**
 * Передача в транзакции создания обращения (вызывает ловушка claim): блокирует строку и говорит, свободна ли она.
 * Уже переданная сессия: false, второе обращение не создаётся (двойное нажатие "Нужен сотрудник").
 */
export async function claimHandoffTx(tx: Tx, sessionId: string): Promise<boolean> {
  const [row] = await tx.select({ handedOffOn: visitorSessions.handedOffOn }).from(visitorSessions).where(eq(visitorSessions.sessionId, sessionId)).for('update');
  return Boolean(row && !row.handedOffOn);
}

/** Отметка передачи в той же транзакции: гость и обращение. */
export async function recordHandoffTx(tx: Tx, sessionId: string, input: { guestUserId: string; ticketId: string }): Promise<void> {
  await tx
    .update(visitorSessions)
    .set({ guestUserId: input.guestUserId, ticketId: input.ticketId, handedOffOn: sql`now()` })
    .where(and(eq(visitorSessions.sessionId, sessionId), isNull(visitorSessions.handedOffOn)));
}

/** Имя, телефон и страница сессий гостей: экран "Неопознанные" (решение 8 плана C4). Только система. */
export async function sessionsOfGuestsTx(actor: SystemActor, guestUserIds: string[]): Promise<Map<string, { name: string; phone: string; page: string | null }>> {
  if (guestUserIds.length === 0) return new Map();
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ guestUserId: visitorSessions.guestUserId, name: visitorSessions.name, phone: visitorSessions.phone, page: visitorSessions.page })
      .from(visitorSessions)
      .where(sql`${visitorSessions.guestUserId} = any(${sql.param(guestUserIds.slice(0, 200))}::uuid[])`),
  );
  return new Map(rows.filter((r) => r.guestUserId).map((r) => [r.guestUserId as string, { name: r.name, phone: r.phone, page: r.page }]));
}

/**
 * "Спам" по обращению посетителя: адрес сессии закрыт для новых сессий на 30 дней, а уже открытые с того же адреса
 * сессии, которые ещё не переданы сотруднику (вторая вкладка, второй токен), гасятся сразу. Переданные сессии того
 * же адреса не трогаются: по их обращениям сотрудник решает отдельно. Не сессия посетителя: false.
 */
export async function markSpamTx(actor: SystemActor, ticketId: string, staffUserId: string): Promise<boolean> {
  return withActor(actor, async (tx) => {
    const rows = await tx
      .update(visitorSessions)
      .set({ spamOn: sql`now()`, expiresOn: sql`least(${visitorSessions.expiresOn}, now())` })
      .where(eq(visitorSessions.ticketId, ticketId))
      .returning({ sessionId: visitorSessions.sessionId, ipHash: visitorSessions.ipHash });
    const hashes = [...new Set(rows.map((r) => r.ipHash).filter((h): h is string => h !== null))];
    if (hashes.length > 0)
      await tx
        .update(visitorSessions)
        .set({ expiresOn: sql`least(${visitorSessions.expiresOn}, now())` })
        .where(and(inArray(visitorSessions.ipHash, hashes), isNull(visitorSessions.handedOffOn)));
    // Закрытие адреса на 30 дней пишется в журнал в той же транзакции (проверка C4): кто отметил и какое обращение.
    if (rows.length > 0) await writeAudit(tx, { action: 'channel.visitor_blocked', objectType: 'ticket', objectId: ticketId, diff: { by: staffUserId, days: VISITOR_SPAM_DAYS } });
    return rows.length > 0;
  });
}

/**
 * Ночная очистка: сессии через 30 дней после срока и после отметки "Спам" (решение 11 плана C4). Пачками своими
 * короткими транзакциями (HDH1, М4; решение 0600): после долгого простоя очистки одна транзакция не держит таблицу.
 */
export async function purgeSessionsTx(actor: SystemActor, now: Date): Promise<number> {
  const border = new Date(now.getTime() - VISITOR_KEEP_DAYS * 86_400_000);
  const spamBorder = new Date(now.getTime() - VISITOR_SPAM_DAYS * 86_400_000);
  return deleteInBatches(actor, {
    table: visitorSessions,
    id: visitorSessions.sessionId,
    where: and(lt(visitorSessions.expiresOn, border), or(isNull(visitorSessions.spamOn), lt(visitorSessions.spamOn, spamBorder))),
  });
}
