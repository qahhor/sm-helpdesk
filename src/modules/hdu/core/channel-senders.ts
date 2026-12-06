import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { withIdentity } from '@/db/with-identity';
import { writeAudit } from '@/modules/hdc/api';
import { cleanUserText } from '@/modules/hdc/pref';
import { authUser } from '../auth-schema';
import { SERVICE_ORG_ID } from '../pref';
import { contactIdentities, type IdentityKind, memberships } from '../schema';
import { syntheticEmail } from '../util';
import { ensureServiceOrgTx, senderOrgTx } from './guests';

// Модуль hdu, слой core: кто написал в канал (ТЗ 19.6 "кто такой отправитель", CH-14; план C0, решение 8).
// Привязка linked: пользователь портала, обращения в его организации. Привязка phone_match: мессенджер подтвердил
// номер, он совпал ровно с одним пользователем (саму сверку номеров делает C1: телефонов пользователей в портале
// пока нет, решение 0261); обращения в его организации, видит только свои. Иначе гость: учётная запись без входа
// с членством guest в служебной организации "Неопознанные", один гость на аккаунт канала.

const SYSTEM = { type: 'system', job: 'identity.channel' } as const;
const NAME_MAX = 100;

export type ChannelSender =
  | { state: 'linked' | 'phone_match'; userId: string; orgId: string; locale: 'ru' | 'uz' | 'en' | null }
  | { state: 'guest'; userId: string; orgId: string; locale: 'ru' | 'uz' | 'en' | null }
  /** Привязка есть, но у человека нет членства, дающего вход (сотрудник, отключённая организация). */
  | { state: 'none'; userId: string; locale: 'ru' | 'uz' | 'en' | null };

const cleanName = (value: string | undefined, fallback: string) =>
  cleanUserText(value ?? '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, NAME_MAX) || fallback;

export async function resolveChannelSenderTx(input: { kind: IdentityKind; externalId: string; displayName?: string }): Promise<ChannelSender> {
  const known = await withIdentity(SYSTEM, (tx) =>
    tx
      .select({ userId: contactIdentities.userId, verified: contactIdentities.verified, lastOrgId: authUser.lastOrgId, locale: authUser.locale })
      .from(contactIdentities)
      .innerJoin(authUser, eq(authUser.id, contactIdentities.userId))
      .where(and(eq(contactIdentities.kind, input.kind), eq(contactIdentities.externalId, input.externalId)))
      .limit(1),
  );
  const row = known[0];
  if (row && row.verified !== 'none') {
    const orgId = await senderOrgTx(row.userId, row.lastOrgId);
    const locale = row.locale ?? null;
    return orgId ? { state: row.verified, userId: row.userId, orgId, locale } : { state: 'none', userId: row.userId, locale };
  }
  if (row) {
    await ensureGuestMembership(row.userId);
    return { state: 'guest', userId: row.userId, orgId: SERVICE_ORG_ID, locale: row.locale ?? null };
  }
  return createChannelGuest(input);
}

async function ensureGuestMembership(userId: string): Promise<void> {
  await ensureServiceOrgTx();
  await withIdentity(SYSTEM, async (tx) => {
    const joined = await tx
      .insert(memberships)
      .values({ orgId: SERVICE_ORG_ID, userId, role: 'client_user', source: 'guest' })
      .onConflictDoNothing()
      .returning({ userId: memberships.userId });
    if (joined.length > 0)
      await writeAudit(tx, { action: 'member.joined', objectType: 'membership', objectId: userId, orgId: SERVICE_ORG_ID, diff: { role: 'client_user', source: 'guest' } });
  });
}

/** Новый гость из канала. Один гость на аккаунт канала: параллельные события одного человека ждут друг друга. */
async function createChannelGuest(input: { kind: IdentityKind; externalId: string; displayName?: string }): Promise<ChannelSender> {
  await ensureServiceOrgTx();
  return withIdentity(SYSTEM, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`channel-guest:${input.kind}:${input.externalId}`}))`);
    const again = await tx
      .select({ userId: contactIdentities.userId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.kind, input.kind), eq(contactIdentities.externalId, input.externalId)))
      .limit(1);
    let userId = again[0]?.userId;
    if (!userId) {
      const name = cleanName(input.displayName, input.externalId);
      const [created] = await tx.insert(authUser).values({ name, email: syntheticEmail(), emailVerified: false }).returning({ id: authUser.id });
      if (!created) throw new Error('гость канала не создан');
      userId = created.id;
      await tx.insert(contactIdentities).values({
        userId,
        kind: input.kind,
        externalId: input.externalId,
        displayName: cleanName(input.displayName, input.externalId).slice(0, NAME_MAX),
        verified: 'none',
        verifiedOn: new Date(),
        source: 'messenger',
      });
    }
    const joined = await tx
      .insert(memberships)
      .values({ orgId: SERVICE_ORG_ID, userId, role: 'client_user', source: 'guest' })
      .onConflictDoNothing()
      .returning({ userId: memberships.userId });
    if (joined.length > 0)
      await writeAudit(tx, { action: 'member.joined', objectType: 'membership', objectId: userId, orgId: SERVICE_ORG_ID, diff: { role: 'client_user', source: 'guest' } });
    return { state: 'guest', userId, orgId: SERVICE_ORG_ID, locale: null };
  });
}

/** Привязка аккаунта канала без создания гостя: linked, phone_match, none (гость) или нет строки. */
export async function channelVerifiedTx(kind: IdentityKind, externalId: string): Promise<'linked' | 'phone_match' | 'none' | null> {
  const rows = await withIdentity(SYSTEM, (tx) =>
    tx
      .select({ verified: contactIdentities.verified })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.kind, kind), eq(contactIdentities.externalId, externalId)))
      .limit(1),
  );
  return rows[0]?.verified ?? null;
}

