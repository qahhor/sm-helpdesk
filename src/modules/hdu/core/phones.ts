import 'server-only';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { type ClientActor, withActor } from '@/db/with-actor';
import { withIdentity } from '@/db/with-identity';
import { writeAudit } from '@/modules/hdc/api';
import { authUser } from '../auth-schema';
import { contactIdentities, type IdentityKind } from '../schema';
import { senderOrgTx } from './guests';

// Модуль hdu, слой core: номера телефонов пользователей (веха C1, CH-08, CH-15; план C1, решение 5; ответ владельца
// 0262, пункт 1). Номер хранится строкой hdu_contact_identities вида phone в виде +цифры, один на пользователя и один
// пользователь на номер. Источники: Telegram привязанного пользователя (source messenger, verified linked) и
// сотрудник в карточке (source staff). Номер, которым поделился неопознанный отправитель, совпал с номером ровно
// одного действующего клиента: привязка канала phone_match. Сам номер в журнал аудита не пишется.

const SYSTEM = { type: 'system', job: 'identity.phone', wide: 'self' } as const;

/** Номера пользователей для карточки организации у сотрудника. */
export async function phonesOfTx(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await withIdentity(SYSTEM, (tx) =>
    tx
      .select({ userId: contactIdentities.userId, phone: contactIdentities.externalId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.kind, 'phone'), inArray(contactIdentities.userId, userIds))),
  );
  return new Map(rows.map((r) => [r.userId, r.phone]));
}

/**
 * Владелец номера для подсказки сотруднику (веха C4; план C4, решение 8; C-T4): пользователь с этим номером и его
 * организация. Только подсказка "Возможно: ...": права посетителю она не даёт, привязку не создаёт.
 */
export async function phoneOwnerTx(phone: string): Promise<{ userId: string; name: string; orgId: string } | null> {
  const rows = await withIdentity(SYSTEM, (tx) =>
    tx
      .select({ userId: contactIdentities.userId, name: authUser.name, lastOrgId: authUser.lastOrgId })
      .from(contactIdentities)
      .innerJoin(authUser, eq(authUser.id, contactIdentities.userId))
      .where(and(eq(contactIdentities.kind, 'phone'), eq(contactIdentities.externalId, phone)))
      .limit(1),
  );
  const found = rows[0];
  if (!found) return null;
  const orgId = await senderOrgTx(found.userId, found.lastOrgId);
  return orgId ? { userId: found.userId, name: found.name, orgId } : null;
}

/** Свой номер глазами клиента: номер и откуда он. */
export async function ownPhoneTx(actor: ClientActor): Promise<{ phone: string; source: string } | null> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ phone: contactIdentities.externalId, source: contactIdentities.source })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.userId, actor.userId), eq(contactIdentities.kind, 'phone')))
      .limit(1),
  );
  return rows[0] ?? null;
}

type Tx = Parameters<Parameters<typeof withIdentity>[1]>[0];

/** Номер занят другим пользователем: true. */
async function takenTx(tx: Tx, phone: string, userId: string): Promise<boolean> {
  const rows = await tx
    .select({ userId: contactIdentities.userId })
    .from(contactIdentities)
    .where(and(eq(contactIdentities.kind, 'phone'), eq(contactIdentities.externalId, phone), ne(contactIdentities.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

/** Номер пользователя сейчас, в транзакции изменения. */
async function currentPhoneTx(tx: Tx, userId: string): Promise<string | null> {
  const rows = await tx.select({ phone: contactIdentities.externalId }).from(contactIdentities).where(and(eq(contactIdentities.userId, userId), eq(contactIdentities.kind, 'phone'))).limit(1);
  return rows[0]?.phone ?? null;
}

/**
 * Номер пользователя сменился или удалён (проверка 07.12.2026): опознание его каналов по номеру (phone_match) больше
 * ничем не подтверждено и снимается в той же транзакции, с записью в журнале аудита. Полная привязка кодом остаётся.
 * Аккаунт мессенджера при следующем сообщении опознаётся заново: по новому номеру или гостем.
 */
async function revokePhoneMatchTx(tx: Tx, userId: string, orgId?: string): Promise<void> {
  const revoked = await tx
    .delete(contactIdentities)
    .where(and(eq(contactIdentities.userId, userId), ne(contactIdentities.kind, 'phone'), eq(contactIdentities.verified, 'phone_match')))
    .returning({ kind: contactIdentities.kind });
  for (const row of revoked) {
    if (row.kind === 'telegram' || row.kind === 'whatsapp')
      await writeAudit(tx, { action: row.kind === 'telegram' ? 'telegram.unlinked' : 'whatsapp.unlinked', objectType: 'user', objectId: userId, ...(orgId ? { orgId } : {}), diff: { reason: 'phone_changed' } });
    else await writeAudit(tx, { action: 'member.phone_changed', objectType: 'user', objectId: userId, ...(orgId ? { orgId } : {}), diff: { source: 'system', set: false, revoked: row.kind } });
  }
}

/**
 * Номер в карточке пользователя (сотрудник, решение 5). null: номер снимается. Права сотрудника и членство
 * пользователя в организации проверяет слой api. taken: номер уже у другого пользователя.
 */
export async function setStaffPhoneTx(staffUserId: string, orgId: string, userId: string, phone: string | null): Promise<'ok' | 'taken'> {
  return withIdentity(SYSTEM, async (tx) => {
    if (phone && (await takenTx(tx, phone, userId))) return 'taken';
    const before = await currentPhoneTx(tx, userId);
    await tx.delete(contactIdentities).where(and(eq(contactIdentities.userId, userId), eq(contactIdentities.kind, 'phone')));
    if (before !== null && before !== phone) await revokePhoneMatchTx(tx, userId, orgId);
    if (phone) await tx.insert(contactIdentities).values({ userId, kind: 'phone', externalId: phone, verified: 'none', verifiedOn: sql`now()`, source: 'staff' });
    await writeAudit(tx, { action: 'member.phone_changed', objectType: 'user', objectId: userId, orgId, diff: { by: staffUserId, source: 'staff', set: phone !== null } });
    return 'ok';
  });
}

/**
 * Привязанный пользователь поделился номером в Telegram (CH-08): номер подтверждён мессенджером и заменяет прежний.
 * same: тот же номер уже сохранён; taken: номер у другого пользователя.
 */
export async function saveMessengerPhoneTx(userId: string, phone: string): Promise<'saved' | 'same' | 'taken'> {
  return withIdentity(SYSTEM, async (tx) => {
    const current = (await tx.select({ phone: contactIdentities.externalId, verified: contactIdentities.verified }).from(contactIdentities).where(and(eq(contactIdentities.userId, userId), eq(contactIdentities.kind, 'phone'))).limit(1))[0];
    if (current?.phone === phone && current.verified === 'linked') return 'same';
    if (await takenTx(tx, phone, userId)) return 'taken';
    await tx.delete(contactIdentities).where(and(eq(contactIdentities.userId, userId), eq(contactIdentities.kind, 'phone')));
    if (current && current.phone !== phone) await revokePhoneMatchTx(tx, userId);
    await tx.insert(contactIdentities).values({ userId, kind: 'phone', externalId: phone, verified: 'linked', verifiedOn: sql`now()`, source: 'messenger' });
    await writeAudit(tx, { action: 'member.phone_changed', objectType: 'user', objectId: userId, diff: { source: 'messenger', set: true } });
    return 'saved';
  });
}

/**
 * Неопознанный отправитель поделился своим номером (CH-15, C-T4): номер совпал с номером действующего клиента, и
 * аккаунт канала получает привязку phone_match к этому пользователю (строка гостя переходит к нему). Совпадения нет
 * или у пользователя нет членства, дающего вход: unknown, отправитель остаётся гостем.
 */
export async function matchPhoneTx(input: { kind: IdentityKind; externalId: string; displayName: string; phone: string }): Promise<{ state: 'matched'; userId: string } | { state: 'unknown' }> {
  const owner = await withIdentity(SYSTEM, (tx) =>
    tx
      .select({ userId: contactIdentities.userId, lastOrgId: authUser.lastOrgId })
      .from(contactIdentities)
      .innerJoin(authUser, eq(authUser.id, contactIdentities.userId))
      .where(and(eq(contactIdentities.kind, 'phone'), eq(contactIdentities.externalId, input.phone)))
      .limit(1),
  );
  const found = owner[0];
  if (!found || !(await senderOrgTx(found.userId, found.lastOrgId))) return { state: 'unknown' };
  return withIdentity(SYSTEM, async (tx) => {
    const current = (await tx.select({ identityId: contactIdentities.identityId, verified: contactIdentities.verified }).from(contactIdentities).where(and(eq(contactIdentities.kind, input.kind), eq(contactIdentities.externalId, input.externalId))).limit(1).for('update'))[0];
    // Полная привязка сильнее совпадения номера: её не трогаем.
    if (current?.verified === 'linked') return { state: 'unknown' as const };
    // У пользователя уже есть другой аккаунт этого вида (один на пользователя, hdu_contact_identities_u2): второй
    // аккаунт по номеру не опознаётся, остаётся гостем (проверка C1, В1).
    const other = await tx
      .select({ identityId: contactIdentities.identityId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.userId, found.userId), eq(contactIdentities.kind, input.kind), ne(contactIdentities.externalId, input.externalId)))
      .limit(1);
    if (other.length > 0) return { state: 'unknown' as const };
    if (current) await tx.update(contactIdentities).set({ userId: found.userId, verified: 'phone_match', verifiedOn: sql`now()` }).where(eq(contactIdentities.identityId, current.identityId));
    else
      await tx.insert(contactIdentities).values({ userId: found.userId, kind: input.kind, externalId: input.externalId, displayName: input.displayName.slice(0, 100), verified: 'phone_match', verifiedOn: sql`now()`, source: 'messenger' });
    await writeAudit(tx, { action: 'channel.phone_matched', objectType: 'user', objectId: found.userId, diff: { kind: input.kind } });
    return { state: 'matched' as const, userId: found.userId };
  });
}

/** Клиент удаляет свой номер в профиле (CH-16). Был номер: true. */
export async function removeOwnPhoneTx(actor: ClientActor): Promise<boolean> {
  return withIdentity(actor, async (tx) => {
    const removed = await tx.delete(contactIdentities).where(and(eq(contactIdentities.userId, actor.userId), eq(contactIdentities.kind, 'phone'))).returning({ identityId: contactIdentities.identityId });
    if (removed.length === 0) return false;
    await revokePhoneMatchTx(tx, actor.userId);
    await writeAudit(tx, { action: 'member.phone_changed', objectType: 'user', objectId: actor.userId, diff: { source: 'client', set: false } });
    return true;
  });
}

/** Номер из мессенджера уходит вместе с отвязкой Telegram (19.17: отвязка удаляет идентификатор). */
export async function removeMessengerPhoneTx(tx: Tx, userId: string): Promise<void> {
  const removed = await tx.delete(contactIdentities).where(and(eq(contactIdentities.userId, userId), eq(contactIdentities.kind, 'phone'), eq(contactIdentities.source, 'messenger'))).returning({ identityId: contactIdentities.identityId });
  if (removed.length > 0) await revokePhoneMatchTx(tx, userId);
}
