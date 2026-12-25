import 'server-only';
import { and, eq, exists, inArray, isNull, or, sql } from 'drizzle-orm';
import { searchText } from '@/db/search';
import { withIdentity } from '@/db/with-identity';
import { writeAudit } from '@/modules/hdc/api';
import { authUser } from '../auth-schema';
import { contactIdentities, linkCodes, memberships, organizations } from '../schema';
import { newToken } from '../tokens';
import { signInMemberships } from './access';
import { findStaff } from './staff';
import { LINK_CODE_TTL_SEC } from './telegram';

// Модуль hdu, слой core: пересылка сообщения клиента сотрудником (веха C1, CH-29; план C1, решение 12). Сотрудник
// привязывает свой Telegram тем же одноразовым кодом, что клиент; код создаёт система по проверенной сессии
// сотрудника (политика кодов пускает клиента только к своему коду). По привязанному аккаунту бот узнаёт сотрудника
// и предлагает, от чьего имени создать обращение: клиенты по аккаунту Telegram отправителя или по поиску.

const SYSTEM = { type: 'system', job: 'identity.forward', wide: 'self' } as const;

/** Код привязки Telegram для сотрудника. Прежние неиспользованные коды отменяются. */
export async function createStaffLinkCodeTx(userId: string): Promise<string> {
  const { token, hash } = newToken();
  await withIdentity(SYSTEM, async (tx) => {
    await tx.update(linkCodes).set({ usedOn: sql`now()` }).where(and(eq(linkCodes.userId, userId), eq(linkCodes.kind, 'telegram'), isNull(linkCodes.usedOn)));
    await tx.insert(linkCodes).values({ userId, kind: 'telegram', codeHash: hash, expiresOn: sql`now() + make_interval(secs => ${LINK_CODE_TTL_SEC})` });
  });
  return token;
}

export type StaffOfChannel = { userId: string; name: string; email: string; role: string; isLead: boolean };

/** Сотрудник, к которому полностью привязан аккаунт Telegram. Не сотрудник или отключён: null. */
export async function staffOfTelegramTx(externalId: string): Promise<StaffOfChannel | null> {
  const rows = await withIdentity(SYSTEM, (tx) =>
    tx
      .select({ userId: contactIdentities.userId, name: authUser.name, email: authUser.email })
      .from(contactIdentities)
      .innerJoin(authUser, eq(authUser.id, contactIdentities.userId))
      .where(and(eq(contactIdentities.kind, 'telegram'), eq(contactIdentities.externalId, externalId), eq(contactIdentities.verified, 'linked')))
      .limit(1),
  );
  const row = rows[0];
  if (!row) return null;
  const staff = await findStaff(row.userId);
  if (!staff || staff.state !== 'active' || staff.role === 'agent_bot') return null;
  return { userId: row.userId, name: row.name, email: row.email, role: staff.role, isLead: staff.isLead };
}

export type ForwardOption = { userId: string; orgId: string; person: string; org: string };

const LIMIT = 5;

/** Клиент по аккаунту Telegram автора пересланного сообщения: его организации с правом входа. */
export async function clientsOfTelegramTx(externalId: string): Promise<ForwardOption[]> {
  return withIdentity(SYSTEM, async (tx) => {
    const identity = (
      await tx
        .select({ userId: contactIdentities.userId, name: authUser.name })
        .from(contactIdentities)
        .innerJoin(authUser, eq(authUser.id, contactIdentities.userId))
        // Только полная привязка: неподтверждённое совпадение номера не выдаётся сотруднику за клиента (проверка C1, В7).
        .where(and(eq(contactIdentities.kind, 'telegram'), eq(contactIdentities.externalId, externalId), eq(contactIdentities.verified, 'linked')))
        .limit(1)
    )[0];
    if (!identity) return [];
    const orgs = await signInMemberships(tx, eq(memberships.userId, identity.userId)).limit(LIMIT);
    return orgs.map((o) => ({ userId: identity.userId, orgId: o.orgId, person: identity.name, org: o.name }));
  });
}

/** Поиск клиента по части имени человека или названия организации: только участники с правом входа. */
export async function searchClientMembersTx(query: string): Promise<ForwardOption[]> {
  return withIdentity(SYSTEM, async (tx) => {
    const byName = tx.select({ one: sql`1` }).from(authUser).where(and(eq(authUser.id, memberships.userId), searchText(authUser.name, query, 'name')));
    const rows = await signInMemberships(tx, or(searchText(organizations.name, query, 'name'), exists(byName)))
      .orderBy(organizations.name)
      .limit(LIMIT);
    if (rows.length === 0) return [];
    const names = await tx.select({ id: authUser.id, name: authUser.name }).from(authUser).where(inArray(authUser.id, rows.map((r) => r.userId)));
    const byId = new Map(names.map((n) => [n.id, n.name]));
    return rows.map((r) => ({ userId: r.userId, orgId: r.orgId, person: byId.get(r.userId) ?? '', org: r.name }));
  });
}

/** Свой привязанный Telegram сотрудника: для учётной записи сотрудника. */
export async function staffTelegramTx(userId: string): Promise<{ displayName: string | null; linkedOn: Date } | null> {
  const rows = await withIdentity(SYSTEM, (tx) =>
    tx
      .select({ displayName: contactIdentities.displayName, linkedOn: contactIdentities.verifiedOn })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.userId, userId), eq(contactIdentities.kind, 'telegram'), eq(contactIdentities.verified, 'linked')))
      .limit(1),
  );
  return rows[0] ?? null;
}

/** Отвязка Telegram сотрудника кнопкой в учётной записи (проверка C1). Возвращает отвязанный аккаунт. */
export async function unlinkStaffTelegramTx(userId: string): Promise<string | null> {
  return withIdentity(SYSTEM, async (tx) => {
    const removed = await tx
      .delete(contactIdentities)
      .where(and(eq(contactIdentities.userId, userId), eq(contactIdentities.kind, 'telegram')))
      .returning({ externalId: contactIdentities.externalId });
    if (removed.length === 0) return null;
    await writeAudit(tx, { action: 'telegram.unlinked', objectType: 'user', objectId: userId });
    return removed[0]?.externalId ?? null;
  });
}
