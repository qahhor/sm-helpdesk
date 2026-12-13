import 'server-only';
import { asc, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { writeAudit } from '@/modules/hdc/api';
import type { BillingInstance } from '../billing/types';
import { orgBilling, organizations } from '../schema';

// Модуль hdu, слой core: снимок установки из биллинга Smartup (план INT1, шаг INT1-2, решение 0433; миграция 0380).
// Таблица предметной области: запросы идут в транзакции актора (withActor, роль hub_app), права держит RLS: читают
// сотрудники и система, привязку ставят и снимают Customer Care и администратор, снимок пишет система или они же.

export type OrgBillingRow = typeof orgBilling.$inferSelect;

const snapshotOf = (instance: BillingInstance, now: Date) => ({
  instanceName: instance.name,
  instanceCode: instance.code,
  instanceUrl: instance.url,
  stateCode: instance.stateCode,
  stateName: instance.stateName,
  categoryName: instance.categoryName,
  versionName: instance.versionName,
  licenceEndOn: instance.licenceEndOn,
  serverOnline: instance.serverOnline,
  clientPersonId: instance.clientPersonId,
  tin: instance.tin,
  salesManager: instance.salesManager,
  onboardingManager: instance.onboardingManager,
  responsibleManager: instance.responsibleManager,
  activityTypes: instance.activityTypes,
  licences: instance.licences,
  syncedOn: now,
  syncError: null,
});

export async function orgBillingTx(tx: Tx, orgId: string): Promise<OrgBillingRow | null> {
  const [row] = await tx.select().from(orgBilling).where(eq(orgBilling.orgId, orgId)).limit(1);
  return row ?? null;
}

/** Организация, к которой уже привязана установка, или null. */
export async function orgOfInstanceTx(tx: Tx, instanceId: number): Promise<string | null> {
  const [row] = await tx.select({ orgId: orgBilling.orgId }).from(orgBilling).where(eq(orgBilling.instanceId, instanceId)).limit(1);
  return row?.orgId ?? null;
}

/** ИНН организации портала: подсказка при поиске установки. */
export async function orgTinTx(tx: Tx, orgId: string): Promise<{ inn: string | null; name: string } | null> {
  const [row] = await tx.select({ inn: organizations.inn, name: organizations.name }).from(organizations).where(eq(organizations.orgId, orgId)).limit(1);
  return row ?? null;
}

/** Привязка со снимком и запись в журнал аудита одной транзакцией. */
export async function linkOrgBillingTx(tx: Tx, input: { orgId: string; instance: BillingInstance; linkedBy: string; now: Date }): Promise<void> {
  await tx.insert(orgBilling).values({ orgId: input.orgId, instanceId: input.instance.instanceId, linkedBy: input.linkedBy, ...snapshotOf(input.instance, input.now) });
  await writeAudit(tx, {
    action: 'org.billing_linked',
    objectType: 'organization',
    objectId: input.orgId,
    orgId: input.orgId,
    diff: { instanceId: input.instance.instanceId, instanceCode: input.instance.code },
  });
}

/** Снятие привязки и запись в журнал аудита одной транзакцией. false: привязки не было. */
export async function unlinkOrgBillingTx(tx: Tx, orgId: string): Promise<boolean> {
  const removed = await tx.delete(orgBilling).where(eq(orgBilling.orgId, orgId)).returning({ instanceId: orgBilling.instanceId });
  const instanceId = removed[0]?.instanceId;
  if (instanceId === undefined) return false;
  await writeAudit(tx, { action: 'org.billing_unlinked', objectType: 'organization', objectId: orgId, orgId, diff: { instanceId } });
  return true;
}

/** Новый снимок той же установки. Установку сменить нельзя: для этого снять привязку и поставить новую. */
export async function saveSnapshotTx(tx: Tx, orgId: string, instance: BillingInstance, now: Date): Promise<void> {
  await tx
    .update(orgBilling)
    .set(snapshotOf(instance, now))
    .where(sql`${orgBilling.orgId} = ${orgId} and ${orgBilling.instanceId} = ${instance.instanceId}`);
}

/** Неудачная сверка: код ошибки и время попытки; прежний снимок остаётся. */
export async function markSyncErrorTx(tx: Tx, orgId: string, code: string, now: Date): Promise<void> {
  await tx.update(orgBilling).set({ syncError: code, syncedOn: now }).where(eq(orgBilling.orgId, orgId));
}

/** Привязки для ночной сверки: давно не сверенные первыми. */
export function linksForSyncTx(tx: Tx, limit: number): Promise<{ orgId: string; instanceId: number }[]> {
  return tx
    .select({ orgId: orgBilling.orgId, instanceId: orgBilling.instanceId })
    .from(orgBilling)
    .orderBy(sql`${orgBilling.syncedOn} asc nulls first`, asc(orgBilling.orgId))
    .limit(limit);
}
