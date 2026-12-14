import 'server-only';
import * as z from 'zod';
import { type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { getBilling } from '../billing';
import { type BillingInstanceSummary, BillingUnavailableError } from '../billing/types';
import { linkOrgBillingTx, linksForSyncTx, markSyncErrorTx, type OrgBillingRow, orgBillingTx, orgOfInstanceTx, orgTinTx, saveSnapshotTx, unlinkOrgBillingTx } from '../core/billing';
import { HduError } from '../error';
import { mapUniqueViolation } from '../util';
import { parseInput, uuidInput } from '../input';
import { ORG_MANAGER_ROLES } from '../pref';
import { requireHumanStaff } from './scope';
import type { StaffContext } from './session';

// Модуль hdu, слой api: биллинг Smartup на карточке организации (план INT1, шаг INT1-2, решения 0430, 0433).
// Сотрудник из проверенной сессии, вход по схеме Zod, права здесь и в RLS. Снимок читают все сотрудники-люди;
// искать установку, привязывать, снимать привязку и обновлять снимок могут Customer Care и администратор. Каждый
// запрос в Smartup расходует общий предел сотрудника. Денег в портале нет; в AI, MCP портала и клиенту снимок не уходит.

export type OrgBillingSnapshot = Omit<OrgBillingRow, 'createdBy' | 'modifiedBy' | 'linkedBy'>;
export type OrgBillingView = {
  /** Биллинг подключён (есть адрес и токен Smartup). */
  enabled: boolean;
  link: OrgBillingSnapshot | null;
  canManage: boolean;
  /** ИНН организации портала: подсказка для поиска установки. */
  orgInn: string | null;
  orgName: string;
};

const canManage = (ctx: StaffContext): boolean => (ORG_MANAGER_ROLES as readonly string[]).includes(ctx.actor.staffRole);

function requireManager(ctx: StaffContext): void {
  requireHumanStaff(ctx);
  if (!canManage(ctx)) throw new HduError('forbidden');
}

async function spendLookup(ctx: StaffContext, now: Date): Promise<void> {
  const limit = await consumeRateLimit(rateKey('billing-lookup:user', ctx.actor.userId), RATE_RULES.billingLookupPerUser, now);
  if (!limit.allowed) throw new HduError('rate_limited', { retryAfterSec: limit.retryAfterSec });
}

const unavailable = (error: unknown): never => {
  if (error instanceof BillingUnavailableError) throw new HduError('billing_unavailable');
  throw error;
};

/** Блок "Лицензия" на карточке организации. Организации нет: not_found. */
export async function orgBillingView(ctx: StaffContext, orgIdInput: unknown): Promise<OrgBillingView> {
  requireHumanStaff(ctx);
  const orgId = parseInput(uuidInput, orgIdInput);
  const { row, org } = await withActor(ctx.actor, async (tx) => ({ row: await orgBillingTx(tx, orgId), org: await orgTinTx(tx, orgId) }));
  if (!org) throw new HduError('not_found');
  let link: OrgBillingSnapshot | null = null;
  if (row) {
    const snapshot: Partial<typeof row> = { ...row };
    delete snapshot.createdBy;
    delete snapshot.modifiedBy;
    delete snapshot.linkedBy;
    link = snapshot as OrgBillingSnapshot;
  }
  return { enabled: getBilling().enabled, link, canManage: canManage(ctx), orgInn: org.inn, orgName: org.name };
}

const searchInput = z.object({ query: z.string().trim().min(2).max(100) });

/** Поиск установки по названию или ИНН: Customer Care и администратор, не больше 20 строк, с пометкой "уже привязана". */
export async function searchBillingInstances(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<(BillingInstanceSummary & { linkedOrgId: string | null })[]> {
  requireManager(ctx);
  const { query } = parseInput(searchInput, input);
  const billing = getBilling();
  if (!billing.enabled) throw new HduError('billing_unavailable');
  await spendLookup(ctx, now);
  const found = await billing.search(query).catch(unavailable);
  return withActor(ctx.actor, async (tx) => Promise.all(found.map(async (item) => ({ ...item, linkedOrgId: await orgOfInstanceTx(tx, item.instanceId) }))));
}

const linkInput = z.object({ orgId: uuidInput, instanceId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) });

/**
 * Привязка организации к установке: установка читается из биллинга заново (вход с формы не доверяется), снимок и
 * запись журнала одной транзакцией. Установка уже у другой организации: billing_taken; у этой организации уже есть
 * привязка: сначала снять её (billing_taken).
 */
export async function linkOrgBilling(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<void> {
  requireManager(ctx);
  const data = parseInput(linkInput, input);
  const billing = getBilling();
  if (!billing.enabled) throw new HduError('billing_unavailable');
  await spendLookup(ctx, now);
  const instance = await billing.read(data.instanceId).catch(unavailable);
  if (!instance) throw new HduError('not_found');
  // Параллельная привязка той же установки: уникальный индекс hdu_org_billing_u1 даёт billing_taken (план HDU1, К3).
  await mapUniqueViolation(() => withActor(ctx.actor, async (tx) => {
    if (!(await orgTinTx(tx, data.orgId))) throw new HduError('not_found');
    if ((await orgBillingTx(tx, data.orgId)) || (await orgOfInstanceTx(tx, data.instanceId))) throw new HduError('billing_taken');
    await linkOrgBillingTx(tx, { orgId: data.orgId, instance, linkedBy: ctx.actor.userId, now });
  }), 'billing_taken');
}

/** Снятие привязки с записью в журнал. Привязки не было: not_found. */
export async function unlinkOrgBilling(ctx: StaffContext, orgIdInput: unknown): Promise<void> {
  requireManager(ctx);
  const orgId = parseInput(uuidInput, orgIdInput);
  const removed = await withActor(ctx.actor, (tx) => unlinkOrgBillingTx(tx, orgId));
  if (!removed) throw new HduError('not_found');
}

/** Кнопка "Обновить": новый снимок той же установки сейчас. Сбой Smartup записывается кодом в строку. */
export async function refreshOrgBilling(ctx: StaffContext, orgIdInput: unknown, now: Date = new Date()): Promise<void> {
  requireManager(ctx);
  const orgId = parseInput(uuidInput, orgIdInput);
  const billing = getBilling();
  if (!billing.enabled) throw new HduError('billing_unavailable');
  const row = await withActor(ctx.actor, (tx) => orgBillingTx(tx, orgId));
  if (!row) throw new HduError('not_found');
  await spendLookup(ctx, now);
  const outcome = await syncOne(billing, row.instanceId);
  await withActor(ctx.actor, (tx) => (outcome.ok ? saveSnapshotTx(tx, orgId, outcome.instance, now) : markSyncErrorTx(tx, orgId, outcome.code, now)));
  if (!outcome.ok) throw new HduError(outcome.code === 'not_found' ? 'not_found' : 'billing_unavailable');
}

type SyncOutcome = { ok: true; instance: NonNullable<Awaited<ReturnType<ReturnType<typeof getBilling>['read']>>> } | { ok: false; code: string };

async function syncOne(billing: ReturnType<typeof getBilling>, instanceId: number): Promise<SyncOutcome> {
  try {
    const instance = await billing.read(instanceId);
    return instance ? { ok: true, instance } : { ok: false, code: 'not_found' };
  } catch (error) {
    if (error instanceof BillingUnavailableError) return { ok: false, code: error.code };
    throw error;
  }
}

/** Сколько привязок сверяет один ночной запуск. */
export const BILLING_SYNC_BATCH = 500;

/**
 * Ночная сверка снимков (задача billing.sync): давно не сверенные первыми, по одной установке, без параллельных
 * запросов. Биллинг не подключён: ничего не делает. Smartup недоступен: код в строке, следующая попытка следующей ночью.
 */
export async function syncOrgBilling(now: Date = new Date()): Promise<{ synced: number; failed: number }> {
  const billing = getBilling();
  if (!billing.enabled) return { synced: 0, failed: 0 };
  const actor: SystemActor = { type: 'system', job: 'billing.sync' };
  const links = await withActor(actor, (tx) => linksForSyncTx(tx, BILLING_SYNC_BATCH));
  let synced = 0;
  let failed = 0;
  for (const link of links) {
    const outcome = await syncOne(billing, link.instanceId);
    await withActor(actor, (tx) => (outcome.ok ? saveSnapshotTx(tx, link.orgId, outcome.instance, now) : markSyncErrorTx(tx, link.orgId, outcome.code, now)));
    if (outcome.ok) synced += 1;
    else failed += 1;
  }
  logEvent('info', 'billing.synced', { synced, failed });
  return { synced, failed };
}
