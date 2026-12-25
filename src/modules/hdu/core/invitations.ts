import 'server-only';
import { and, desc, eq, gt, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type ClientActor, type StaffActor, withActor } from '@/db/with-actor';
import { withIdentity } from '@/db/with-identity';
import { writeAudit } from '@/modules/hdc/api';
import { authUser } from '../auth-schema';
import { HduError } from '../error';
import { type ClientRole, INVITATION_TTL_SEC, INVITATIONS_LIST_LIMIT, type MembershipSource } from '../pref';
import { invitations, memberships, organizations, staff } from '../schema';
import { newToken } from '../tokens';
import { signInMemberships } from './access';
import { recordGuestMergeTx } from './guests';

// Модуль hdu, слой core: приглашения в организацию клиента (FR-ID-08). Токен хранится хешем.
// Создание и отзыв идут от имени приглашающего: политики базы пускают администратора клиента
// только в свою организацию и только от своего имени. Принятие выполняет система.


const SYSTEM = { type: 'system', job: 'identity.invitation' } as const;

/**
 * Адрес уже у сотрудника портала. Таблицу сотрудников видит только система (миграция 0005): читает она, ответ
 * только да или нет. Принятие проверяет то же самое ещё раз в своей транзакции.
 */
async function isStaffEmail(email: string): Promise<boolean> {
  const rows = await withIdentity({ ...SYSTEM, wide: 'entry' }, (tx) =>
    tx.select({ userId: staff.userId }).from(staff).innerJoin(authUser, eq(authUser.id, staff.userId)).where(eq(authUser.email, email)).limit(1),
  );
  return rows.length > 0;
}

/**
 * Прежние ждущие приглашения на тот же адрес в ту же организацию отменяются: действует только последняя ссылка.
 * Каждый отзыв пишется в журнал в той же транзакции (план HDU1, А3).
 */
async function revokeReplacedTx(tx: Tx, orgId: string, email: string): Promise<void> {
  const replaced = await tx
    .update(invitations)
    .set({ revokedOn: sql`now()` })
    .where(and(eq(invitations.orgId, orgId), eq(invitations.email, email), isNull(invitations.acceptedOn), isNull(invitations.revokedOn)))
    .returning({ invitationId: invitations.invitationId });
  for (const row of replaced)
    await writeAudit(tx, { action: 'invitation.revoked', objectType: 'invitation', objectId: row.invitationId, orgId, diff: { reason: 'replaced' } });
}

/** Действует: не принято, не отозвано, срок не вышел. */
const pending = () =>
  and(isNull(invitations.acceptedOn), isNull(invitations.revokedOn), gt(invitations.expiresOn, sql`now()`));

/**
 * Новое приглашение одной транзакцией с записью аудита. Действующий участник с этим адресом (подтверждённым или
 * адресом из Smartup) приглашению не подлежит, отключённый тоже (member_disabled), адрес сотрудника тоже (email_taken).
 * Прежнее ждущее приглашение на тот же адрес в ту же организацию отменяется.
 */
export async function createInvitation(
  actor: ClientActor | StaffActor,
  input: { orgId: string; email: string; role: ClientRole },
): Promise<{ invitationId: string; token: string }> {
  const { token, hash } = newToken();
  // Адрес сотрудника участником клиента не станет: отказ сразу приглашающему, а не получателю (план HDU1, А2).
  if (await isStaffEmail(input.email)) throw new HduError('email_taken');
  const invitationId = await withIdentity(actor, async (tx) => {
    // Членство человека с этим адресом: подтверждённым или адресом из Smartup, который ещё не подтверждён
    // (участник Smartup, решение 0013; план HDU1, А1). Гость и участник группы Telegram (веха C2) приглашаются:
    // принятие сделает его обычным участником.
    const member = await tx
      .select({ state: memberships.state })
      .from(memberships)
      .innerJoin(authUser, eq(authUser.id, memberships.userId))
      .where(
        and(
          eq(memberships.orgId, input.orgId),
          notInArray(memberships.source, ['guest', 'channel']),
          or(and(eq(authUser.email, input.email), eq(authUser.emailVerified, true)), and(eq(authUser.claimedEmail, input.email), eq(authUser.emailVerified, false))),
        ),
      );
    if (member.some((row) => row.state === 'active')) throw new HduError('already_member');
    // Отключённое членство приглашение не включает (решение 0014 §8а): включает администратор в списке участников.
    if (member.length > 0) throw new HduError('member_disabled');
    await revokeReplacedTx(tx, input.orgId, input.email);
    const row = (
      await tx
        .insert(invitations)
        .values({
          orgId: input.orgId,
          email: input.email,
          role: input.role,
          tokenHash: hash,
          invitedBy: actor.userId,
          expiresOn: sql`now() + make_interval(secs => ${INVITATION_TTL_SEC})`,
        })
        .returning({ invitationId: invitations.invitationId })
    )[0] as { invitationId: string };
    // Адрес в журнал не пишется: он есть в самом приглашении.
    await writeAudit(tx, { action: 'invitation.created', objectType: 'invitation', objectId: row.invitationId, orgId: input.orgId, diff: { role: input.role } });
    return row.invitationId;
  });
  return { invitationId, token };
}

/**
 * Приглашение отправителю письма (решение 13 вехи M4): гость с адресом из письма приглашается в организацию, к которой
 * сотрудник привязал обращение. Создаёт система: приглашать гостей могут и линии, у которых нет права на приглашения
 * клиентов; права сотрудника проверил слой api. Прежнее ждущее приглашение на тот же адрес в ту же организацию
 * отменяется, поэтому повтор после сбоя оставляет одно приглашение.
 */
export async function createGuestInvitation(
  staffUserId: string,
  input: { orgId: string; email: string; guestUserId: string },
): Promise<{ invitationId: string; token: string }> {
  const { token, hash } = newToken();
  const invitationId = await withIdentity({ ...SYSTEM, orgId: input.orgId }, async (tx) => {
    await revokeReplacedTx(tx, input.orgId, input.email);
    const [row] = await tx
      .insert(invitations)
      .values({
        orgId: input.orgId,
        email: input.email,
        role: 'client_user',
        tokenHash: hash,
        invitedBy: staffUserId,
        guestUserId: input.guestUserId,
        expiresOn: sql`now() + make_interval(secs => ${INVITATION_TTL_SEC})`,
      })
      .returning({ invitationId: invitations.invitationId });
    if (!row) throw new Error('приглашение гостя не создано');
    await writeAudit(tx, { action: 'invitation.created', objectType: 'invitation', objectId: row.invitationId, orgId: input.orgId, diff: { role: 'client_user', guest: true, by: staffUserId } });
    return row.invitationId;
  });
  return { invitationId, token };
}

export type InvitationRow = {
  invitationId: string;
  email: string;
  role: ClientRole;
  expiresOn: Date;
  acceptedOn: Date | null;
  revokedOn: Date | null;
};

/** Приглашения организации, новые первыми, не больше сотни (проверка main, Q13). Хеш токена не читается: у hub_app нет права на эту колонку. */
export async function listOrgInvitations(actor: ClientActor | StaffActor, orgId: string): Promise<InvitationRow[]> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({
        invitationId: invitations.invitationId,
        email: invitations.email,
        role: invitations.role,
        expiresOn: invitations.expiresOn,
        acceptedOn: invitations.acceptedOn,
        revokedOn: invitations.revokedOn,
      })
      .from(invitations)
      .where(eq(invitations.orgId, orgId))
      .orderBy(desc(invitations.createdOn), desc(invitations.invitationId))
      .limit(INVITATIONS_LIST_LIMIT),
  );
  return rows as InvitationRow[];
}

/** Отзыв ждущего приглашения с записью аудита. Чужое, принятое и истёкшее приглашение для актора не найдено. */
export async function revokeOrgInvitation(actor: ClientActor | StaffActor, orgId: string, invitationId: string): Promise<void> {
  await withIdentity(actor, async (tx) => {
    const revoked = await tx
      .update(invitations)
      .set({ revokedOn: sql`now()` })
      .where(and(eq(invitations.invitationId, invitationId), eq(invitations.orgId, orgId), pending()))
      .returning({ invitationId: invitations.invitationId });
    if (revoked.length === 0) throw new HduError('not_found');
    await writeAudit(tx, { action: 'invitation.revoked', objectType: 'invitation', objectId: invitationId, orgId });
  });
}

/** Действующее приглашение по хешу токена: организация, адрес и есть ли уже учётная запись с этим адресом. */
export async function findPendingInvitation(tokenHash: string): Promise<{ orgName: string; email: string; hasAccount: boolean } | null> {
  return withIdentity({ ...SYSTEM, wide: 'entry' }, async (tx) => {
    const row = (
      await tx
        .select({ orgName: organizations.name, email: invitations.email })
        .from(invitations)
        .innerJoin(organizations, and(eq(organizations.orgId, invitations.orgId), eq(organizations.state, 'active')))
        .where(and(eq(invitations.tokenHash, tokenHash), pending()))
        .limit(1)
    )[0];
    if (!row) return null;
    const account = await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.email, row.email)).limit(1);
    return { ...row, hasAccount: account.length > 0 };
  });
}

/** signIn: ссылка служит входом (новая учётная запись или учётная запись, которой войти нечем). */
export type AcceptResult =
  | { userId: string; orgId: string; created: boolean; signIn: boolean }
  | 'link_invalid'
  | 'email_taken'
  | 'sign_in_required'
  | 'wrong_account';

/**
 * Принятие приглашения одной транзакцией от системы. Ссылка из письма доказала адрес для новой учётной
 * записи: она создаётся с подтверждённым адресом. Существующая учётная запись принимает приглашение
 * только из своей сессии (sessionUserId): иначе пересланная ссылка служила бы входом в неё на 7 дней
 * (проверка main, S3); приглашение при этом остаётся ждущим. Чужая сессия: wrong_account. Исключение:
 * учётной записи нечем войти (только гостевое или отключённое членство), тогда ссылка служит входом, как
 * для новой: доступа к другим организациям у неё нет (итоговая проверка доработки, замечание 1).
 * Адрес сотрудника участником клиента не становится. Отключённое членство приглашение не включает.
 * Гостевое членство становится обычным.
 */
export async function acceptInvitationTx(tokenHash: string, name: string, sessionUserId: string | null, ip?: string | null): Promise<AcceptResult> {
  return withIdentity({ ...SYSTEM, ip, wide: 'entry' }, async (tx) => {
    const invitation = (
      await tx
        .select({
          invitationId: invitations.invitationId,
          orgId: invitations.orgId,
          email: invitations.email,
          role: invitations.role,
          invitedBy: invitations.invitedBy,
          guestUserId: invitations.guestUserId,
        })
        .from(invitations)
        .innerJoin(organizations, and(eq(organizations.orgId, invitations.orgId), eq(organizations.state, 'active')))
        .where(and(eq(invitations.tokenHash, tokenHash), pending()))
        .limit(1)
        .for('update', { of: invitations })
    )[0];
    if (!invitation?.orgId) return 'link_invalid';
    const orgId = invitation.orgId;

    let trusted = false;
    let user = (await tx.select({ id: authUser.id, emailVerified: authUser.emailVerified }).from(authUser).where(eq(authUser.email, invitation.email)).limit(1))[0];
    if (!user && sessionUserId) {
      // Участник Smartup без подтверждённого адреса открыл ссылку в своей сессии: приглашение его, адрес из письма
      // становится его подтверждённым адресом. Вторая учётная запись того же человека не создаётся (план HDU1, А1).
      const own = (await tx.select({ id: authUser.id, emailVerified: authUser.emailVerified }).from(authUser).where(eq(authUser.id, sessionUserId)).limit(1))[0];
      if (own && !own.emailVerified) user = own;
    }
    if (!user && !sessionUserId) {
      // Без сессии: адрес записан у участника Smartup неподтверждённым, и ему есть чем войти. Сначала вход, потом
      // принятие в его сессии; иначе ссылка создала бы ему вторую учётную запись (план HDU1, А1).
      const claimed = await tx
        .select({ id: authUser.id })
        .from(authUser)
        .where(and(eq(authUser.claimedEmail, invitation.email), eq(authUser.emailVerified, false)));
      if (claimed.length > 0 && (await signInMemberships(tx, inArray(memberships.userId, claimed.map((row) => row.id))).limit(1)).length > 0) return 'sign_in_required';
    }
    if (user && (await tx.select({ userId: staff.userId }).from(staff).where(eq(staff.userId, user.id)).limit(1)).length > 0) return 'email_taken';
    if (user) {
      // Отключённое членство приглашение не включает: ответ тот же, что у недействительной ссылки.
      const passive = await tx
        .select({ state: memberships.state })
        .from(memberships)
        .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, user.id), eq(memberships.state, 'passive')))
        .limit(1);
      if (passive.length > 0) return 'link_invalid';
      if (user.id !== sessionUserId) {
        if (sessionUserId !== null) return 'wrong_account';
        const canSignIn = (await signInMemberships(tx, eq(memberships.userId, user.id)).limit(1)).length > 0;
        if (canSignIn) return 'sign_in_required';
        trusted = true;
      }
    }
    const created = !user;
    if (!user) {
      user = (
        await tx
          .insert(authUser)
          .values({ name, email: invitation.email, emailVerified: true })
          .returning({ id: authUser.id, emailVerified: authUser.emailVerified })
      )[0] as { id: string; emailVerified: boolean };
    } else if (!user.emailVerified) {
      // Адрес из письма подтверждён ссылкой. У участника Smartup он заменяет служебный адрес.
      await tx.update(authUser).set({ email: invitation.email, emailVerified: true, claimedEmail: null, updatedAt: sql`now()` }).where(eq(authUser.id, user.id));
    }

    const current = (
      await tx
        .select({ state: memberships.state, source: memberships.source, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, user.id)))
        .limit(1)
    )[0];
    if (current?.state === 'passive') return 'link_invalid';
    if (!current) {
      const byStaff = invitation.invitedBy
        ? (await tx.select({ userId: staff.userId }).from(staff).where(eq(staff.userId, invitation.invitedBy)).limit(1)).length > 0
        : false;
      const source: MembershipSource = byStaff ? 'staff' : 'invite';
      await tx.insert(memberships).values({ orgId, userId: user.id, role: invitation.role as ClientRole, source });
      await tx.update(invitations).set({ acceptedOn: sql`now()` }).where(eq(invitations.invitationId, invitation.invitationId));
      await writeAudit(tx, { action: 'invitation.accepted', objectType: 'invitation', objectId: invitation.invitationId, orgId });
      await writeAudit(tx, { action: 'member.joined', objectType: 'membership', objectId: user.id, orgId, diff: { role: invitation.role, source } });
    } else if (current.source === 'guest' || current.source === 'channel') {
      // Гость стал приглашённым участником: членство получает роль из приглашения и даёт вход.
      const byStaff = invitation.invitedBy
        ? (await tx.select({ userId: staff.userId }).from(staff).where(eq(staff.userId, invitation.invitedBy)).limit(1)).length > 0
        : false;
      const source: MembershipSource = byStaff ? 'staff' : 'invite';
      await tx
        .update(memberships)
        .set({ source, role: invitation.role as ClientRole })
        .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, user.id)));
      await tx.update(invitations).set({ acceptedOn: sql`now()` }).where(eq(invitations.invitationId, invitation.invitationId));
      await writeAudit(tx, { action: 'invitation.accepted', objectType: 'invitation', objectId: invitation.invitationId, orgId });
      await writeAudit(tx, { action: 'member.joined', objectType: 'membership', objectId: user.id, orgId, diff: { role: invitation.role, source, from: 'guest' } });
    } else {
      // Уже действующий участник: приглашение принято, членство не меняется. Роль из приглашения, если она другая,
      // не применяется молча: журнал называет её, решение за администратором (план HDU1, А3).
      await tx.update(invitations).set({ acceptedOn: sql`now()` }).where(eq(invitations.invitationId, invitation.invitationId));
      await writeAudit(tx, {
        action: 'invitation.accepted',
        objectType: 'invitation',
        objectId: invitation.invitationId,
        orgId,
        ...(current.role !== invitation.role ? { diff: { roleIgnored: invitation.role } } : {}),
      });
    }
    await tx.update(authUser).set({ lastOrgId: orgId, updatedAt: sql`now()` }).where(eq(authUser.id, user.id));
    // Ссылка доказала владение адресом: обращения гостя, которому привязка послала это приглашение, перейдут
    // пользователю (решение 13 вехи M4). Другие приглашения на тот же адрес гостей не трогают (итоговая проверка M4).
    if (invitation.guestUserId) await recordGuestMergeTx(tx, invitation.guestUserId, user.id);
    return { userId: user.id, orgId, created, signIn: created || trusted };
  });
}
