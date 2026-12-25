import 'server-only';
import type { Tx } from '@/db/client';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { contactIdentities, guestMerges, type IdentityKind, type IdentityVerified, memberships, organizations } from '../schema';

// Модуль hdu, слой core: привязки каналов человека и организации для карточек сотрудника (веха C7, CH-07, CH-52;
// план C7, решения 10-12). Читает сотрудник под своим актором (политика hdu_contact_identities_internal_select).
// Внешний идентификатор из этого слоя наружу не уходит как есть: слой api показывает номер частично, а идентификатор
// Telegram не показывает совсем.

const MERGE_SYSTEM: SystemActor = { type: 'system', job: 'identity.guest-merge', wide: 'self' };

/**
 * Организация карточки: название и вид. Без соединения с сервером: у служебной организации "Неопознанные" сервера
 * нет, а карточка гостя открывается и там.
 */
export async function cardOrgTx(actor: StaffActor, orgId: string): Promise<{ orgId: string; name: string; kind: string; state: string } | null> {
  const rows = await withActor(actor, (tx) => tx.select({ orgId: organizations.orgId, name: organizations.name, kind: organizations.kind, state: organizations.state }).from(organizations).where(eq(organizations.orgId, orgId)).limit(1));
  return rows[0] ?? null;
}

export type IdentityRow = { kind: IdentityKind; externalId: string; displayName: string | null; verified: IdentityVerified; verifiedOn: Date; isBlocked: boolean };

/** Привязки человека, старые первыми. У человека их единицы: по одной на вид канала. */
export async function identitiesOfTx(actor: StaffActor | SystemActor, userId: string): Promise<IdentityRow[]> {
  return withActor(actor, (tx) =>
    tx
      .select({
        kind: contactIdentities.kind,
        externalId: contactIdentities.externalId,
        displayName: contactIdentities.displayName,
        verified: contactIdentities.verified,
        verifiedOn: contactIdentities.verifiedOn,
        isBlocked: contactIdentities.isBlocked,
      })
      .from(contactIdentities)
      .where(eq(contactIdentities.userId, userId))
      .orderBy(asc(contactIdentities.verifiedOn), asc(contactIdentities.identityId))
      .limit(20),
  );
}

/** Сколько привязок каждого вида у действующих участников организации. */
export async function orgIdentityCountsTx(tx: Tx, orgId: string): Promise<{ kind: IdentityKind; count: number }[]> {
  return tx
    .select({ kind: contactIdentities.kind, count: sql<number>`count(*)::int` })
    .from(contactIdentities)
    .innerJoin(memberships, and(eq(memberships.userId, contactIdentities.userId), eq(memberships.orgId, orgId), eq(memberships.state, 'active')))
    .groupBy(contactIdentities.kind);
}

/**
 * У гостя записано слияние с пользователем, которое ещё не применено (hdu_guest_merges). Таблицу слияний читает
 * только система (миграция 0035): сотруднику уходит один признак, без второго участника слияния.
 */
export async function hasPendingMergeTx(guestUserId: string): Promise<boolean> {
  const rows = await withActor(MERGE_SYSTEM, (tx) =>
    tx
      .select({ mergeId: guestMerges.mergeId })
      .from(guestMerges)
      .where(and(eq(guestMerges.guestUserId, guestUserId), isNull(guestMerges.appliedOn)))
      .limit(1),
  );
  return rows.length > 0;
}
