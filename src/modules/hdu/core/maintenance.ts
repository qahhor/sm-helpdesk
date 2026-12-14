import 'server-only';
import { and, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { withIdentity } from '@/db/with-identity';
import { authSession, authVerification } from '../auth-schema';
import { contextTokenUses, emailTokens, invitations, linkCodes, loginCodes } from '../schema';

// Модуль hdu, слой core: очистка просроченных строк входа (проверка main, Q8; решение 0023 с дополнением M2).
// Без библиотеки входа: файл попадает в команду консоли и в фоновый процесс. Строки портала с хешами ссылок
// (hdu_email_tokens, hdu_link_codes, hdu_login_codes) удаляются по узкому праву миграции 0015: только системой
// и только когда срок вышел больше суток назад.

const SYSTEM = { type: 'system', job: 'maintenance.cleanup' } as const;
const DAY_MS = 86400 * 1000;
/** Приглашения хранятся 30 дней после истечения, принятия или отзыва (план MR5, решение 0501; политика миграции 0500). */
export const INVITATION_KEEP_DAYS = 30;
/** Строк за одну короткую транзакцию: большая очистка не держит блокировки и не копит ответ в памяти (план HDU1, часть Д). */
export const CLEANUP_BATCH = 5000;

/**
 * Удаляет строки таблицы по условию пачками по CLEANUP_BATCH, каждая пачка своей транзакцией. Счёт по rowCount, без
 * возврата удалённых строк. Сбой посреди очистки оставляет удалённое удалённым: следующий запуск доделает остальное.
 */
async function deleteInBatches(table: PgTable, key: PgColumn, where: SQL | undefined): Promise<number> {
  let total = 0;
  for (;;) {
    const deleted = await withIdentity(SYSTEM, async (tx) => {
      const result = await tx.delete(table).where(sql`${key} in (${tx.select({ key }).from(table).where(where).limit(CLEANUP_BATCH)})`);
      return result.rowCount ?? 0;
    });
    total += deleted;
    if (deleted < CLEANUP_BATCH) return total;
  }
}

/**
 * Удаляет сессии, одноразовые значения входа, ссылки и коды, срок которых вышел больше суток назад, использованные
 * токены контекста и приглашения через 30 дней после истечения, принятия или отзыва. Каждая таблица отдельно, пачками.
 */
export async function cleanupAuthRows(now: Date = new Date()): Promise<{ sessions: number; verifications: number; links: number; invitations: number }> {
  const before = new Date(now.getTime() - DAY_MS);
  const sessions = await deleteInBatches(authSession, authSession.id, lt(authSession.expiresAt, before));
  const verifications = await deleteInBatches(authVerification, authVerification.id, lt(authVerification.expiresAt, before));
  const tokens = await deleteInBatches(emailTokens, emailTokens.tokenId, lt(emailTokens.expiresOn, before));
  const links = await deleteInBatches(linkCodes, linkCodes.linkCodeId, lt(linkCodes.expiresOn, before));
  const logins = await deleteInBatches(loginCodes, loginCodes.loginCodeId, lt(loginCodes.expiresOn, before));
  // Использованные токены контекста виджета (план M6, решение 4): срок строки уже включает допуск часов, она не нужна
  // сразу после него. Удалить действующую строку политика не даёт (миграция 0078).
  const contextTokens = await deleteInBatches(contextTokenUses, contextTokenUses.jti, lt(contextTokenUses.expiresOn, sql`now()`));
  // Приглашения с адресом и именем (ТЗ 14.6): граница по часам базы, как в политике, чтобы расхождение часов не
  // привело к отказу политики посреди очистки.
  const keep = sql`now() - make_interval(days => ${INVITATION_KEEP_DAYS})`;
  const oldInvitations = await deleteInBatches(
    invitations,
    invitations.invitationId,
    or(lt(invitations.acceptedOn, keep), lt(invitations.revokedOn, keep), and(isNull(invitations.acceptedOn), isNull(invitations.revokedOn), lt(invitations.expiresOn, keep))),
  );
  return { sessions, verifications, links: tokens + links + logins + contextTokens, invitations: oldInvitations };
}
