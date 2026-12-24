import 'server-only';
import type { Tx } from '@/db/client';
import { type SystemActor, withActor } from '@/db/with-actor';
import { maskedNumber } from '@/lib/masked-number';
import { cleanUserText } from '@/modules/hdc/pref';
import { findOrgMember, findVerifiedEmails } from '../core/members';
import { cardOrgTx, hasPendingMergeTx, identitiesOfTx, type IdentityRow, orgIdentityCountsTx } from '../core/person-card';
import { uuidInput } from '../input';
import { type ClientRole, type MembershipSource, type RecordState, SERVICE_ORG_ID } from '../pref';
import type { IdentityKind, IdentityVerified } from '../schema';
import { requireHumanStaff } from './scope';
import type { StaffContext } from './session';

// Модуль hdu, слой api: человек и его каналы для карточки клиента у сотрудника (веха C7, CH-52; план C7, решения
// 10, 12, 13). Видят все сотрудники-люди, как карточку организации. Человек и организация проверяются чтением
// участника под актором сотрудника: чужого для этой организации человека нет. Номер телефона показывается частично
// (решение 0271, отступление 5), идентификатор Telegram и посетителя чата не показывается: только отображаемое имя.

const SYSTEM: SystemActor = { type: 'system', job: 'identity.person-card' };

export type { IdentityKind, IdentityVerified };

export type PersonIdentity = {
  kind: IdentityKind;
  verified: IdentityVerified;
  verifiedOn: Date;
  /** Что можно показать: номер частично или отображаемое имя в канале. Пусто: показать нечего. */
  label: string | null;
  isBlocked: boolean;
};

export type PersonView = {
  /** Организация карточки из адреса страницы; isService: служебная "Неопознанные". */
  org: { orgId: string; name: string; isService: boolean; activeClient: boolean };
  userId: string;
  name: string;
  /** Адрес только подтверждённый. */
  email: string | null;
  role: ClientRole;
  source: MembershipSource;
  state: RecordState;
  identities: PersonIdentity[];
  /** Гость "Неопознанных": записано слияние с пользователем, обращения перейдут к нему в течение минуты. */
  pendingMerge: boolean;
};

/** Виды привязок, у которых внешний идентификатор и есть номер телефона. */
const NUMBER_KINDS: readonly IdentityKind[] = ['phone', 'call', 'whatsapp'];

function labelOf(row: IdentityRow): string | null {
  if (NUMBER_KINDS.includes(row.kind)) return maskedNumber(row.externalId);
  const name = cleanUserText(row.displayName ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
  // Имя, совпавшее с идентификатором (гость без имени в канале), не показывается.
  return name && name !== row.externalId ? name : null;
}

/** Человек организации с привязками каналов или null: нет такого участника, негодный идентификатор. */
export async function personForStaff(ctx: StaffContext, orgId: unknown, userId: unknown): Promise<PersonView | null> {
  requireHumanStaff(ctx);
  const org = uuidInput.safeParse(orgId);
  const user = uuidInput.safeParse(userId);
  if (!org.success || !user.success) return null;
  const [cardOrg, member] = await Promise.all([cardOrgTx(ctx.actor, org.data), findOrgMember(ctx.actor, org.data, user.data)]);
  if (!cardOrg || !member) return null;
  const [identities, emails, pendingMerge] = await Promise.all([
    identitiesOfTx(ctx.actor, member.userId),
    findVerifiedEmails([member.userId]),
    org.data === SERVICE_ORG_ID ? hasPendingMergeTx(member.userId) : Promise.resolve(false),
  ]);
  return {
    org: { orgId: cardOrg.orgId, name: cardOrg.name, isService: cardOrg.orgId === SERVICE_ORG_ID, activeClient: cardOrg.kind === 'client' && cardOrg.state === 'active' },
    userId: member.userId,
    name: member.name,
    email: emails.get(member.userId) ?? null,
    role: member.role,
    source: member.source,
    state: member.state,
    identities: identities.map((row) => ({ kind: row.kind, verified: row.verified, verifiedOn: row.verifiedOn, label: labelOf(row), isBlocked: row.isBlocked })),
    pendingMerge,
  };
}

/**
 * Номера, с которых человек звонил как неизвестный (привязка вида call у гостя "Неопознанных"): по ним модуль каналов
 * находит его звонки. Номера целиком остаются на сервере: на экран они не уходят (план C7, решение 13).
 */
export async function personCallNumbers(ctx: StaffContext, userId: unknown): Promise<string[]> {
  requireHumanStaff(ctx);
  const user = uuidInput.safeParse(userId);
  if (!user.success) return [];
  return (await identitiesOfTx(ctx.actor, user.data)).filter((row) => row.kind === 'call').map((row) => row.externalId);
}

/** То же для задачи слияния гостя с пользователем (фоновый процесс). */
export async function guestCallNumbers(guestUserId: string): Promise<string[]> {
  return (await identitiesOfTx(SYSTEM, uuidInput.parse(guestUserId))).filter((row) => row.kind === 'call').map((row) => row.externalId);
}

/** Счётчики привязок действующих участников организации по видам канала (вкладка "Все каналы"). */
export async function orgIdentityCounts(ctx: StaffContext, orgId: unknown): Promise<Partial<Record<IdentityKind, number>>> {
  requireHumanStaff(ctx);
  const org = uuidInput.safeParse(orgId);
  if (!org.success) return {};
  return withActor(ctx.actor, (tx) => identityCountsInTx(tx, org.data));
}

export async function identityCountsInTx(tx: Tx, orgId: string): Promise<Partial<Record<IdentityKind, number>>> {
  const rows = await orgIdentityCountsTx(tx, orgId);
  return Object.fromEntries(rows.filter((row) => row.count > 0).map((row) => [row.kind, row.count]));
}
