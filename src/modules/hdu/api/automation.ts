import 'server-only';
import { createHmac } from 'node:crypto';
import { env } from '@/env';
import { and,eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { blockedStaffIdsTx, type StaffMember, staffDirectoryTx } from '../core/staff-lookup';
import { SERVICE_ORG_ID } from '../pref';
import { contactIdentities, organizations, memberships } from '../schema';

/** Проверка пар из CSV одной выборкой в пределах доступных организаций. */
export async function callMembersTx(tx:Tx,orgIds:string[],people:string[]){
  if(!orgIds.length||!people.length)return new Set<string>();
  const rows=await tx.select({orgId:memberships.orgId,userId:memberships.userId}).from(memberships)
    .where(and(inArray(memberships.orgId,orgIds),inArray(memberships.userId,people),eq(memberships.state,'active')));
  return new Set(rows.map(r=>r.orgId+'/'+r.userId));
}

/** Ключи запретов для действующих участников. Номера из модуля не выходят. */
export async function callNumberKeysTx(tx: Tx, orgIds: string[], people: string[]) {
  const pairs = await callMembersTx(tx, orgIds, people);
  const keys = new Map<string, string>();
  if (!pairs.size) return keys;
  const members = [...new Set([...pairs].map(pair => pair.split('/')[1]!))];
  const rows = await tx.select({ userId: contactIdentities.userId, phone: contactIdentities.externalId })
    .from(contactIdentities)
    .where(and(eq(contactIdentities.kind, 'phone'), inArray(contactIdentities.userId, members)));
  const phones = new Map(rows.map(row => [row.userId, row.phone]));
  const key = createHmac('sha256', Buffer.from(env.ENCRYPTION_KEY, 'base64')).update('hdu:cc1:refusal').digest();
  // Смена ключа требует сверки действующих запретов до возобновления набора.
  const version = createHmac('sha256', key).update('version').digest('hex').slice(0, 16);
  for (const pair of pairs) {
    const [org, user] = pair.split('/');
    const phone = phones.get(user!);
    if (phone) keys.set(pair, version + ':' + createHmac('sha256', key).update(org + '/' + phone).digest('hex'));
  }
  return keys;
}

// Модуль hdu, слой api: то, что берёт у идентичности модуль правил автоматизации (hdw; план M8, задача 3).
// Узкий файл: его тянет фоновый процесс. Сотрудников читает система под ролью hub_auth (таблица сотрудников
// закрыта для hub_app), организации читаются в транзакции вызывающего под политикой для сотрудников и системы.

export type { StaffMember } from '../core/staff-lookup';

/** Действующие сотрудники-люди с именами и ролями: исполнители, получатели уведомлений, распределение по кругу. */
export function staffRoster(userId?: string): Promise<StaffMember[]> {
  return staffDirectoryTx({ writersOnly: false, userId });
}

/** Заблокированные сотрудники (HDT2, Б22; решение 0678): их открытые обращения снимает минутная задача. */
export function blockedStaffIds(): Promise<string[]> {
  return blockedStaffIdsTx();
}

/**
 * Руководители линии из справочника (те же роли, что lineLeadsTx): первая линия agent_l1, линия продаж sales,
 * вторая линия и Customer Care agent_l2 и care. Справочник читается до транзакции, поэтому отдельного чтения таблицы
 * сотрудников внутри транзакции обращения нет (HDT2, К13).
 */
export function lineLeadIds(roster: readonly StaffMember[], line: 'l1' | 'l2' | 'sales'): string[] {
  const roles: readonly string[] = line === 'l1' ? ['agent_l1'] : line === 'sales' ? ['sales'] : ['agent_l2', 'care'];
  return roster.filter((member) => member.isLead && roles.includes(member.role)).map((member) => member.userId);
}

export type OrgFacts = { name: string; category: 'A' | 'B' | 'C' | 'D' | null };

/** Месячный реестр включает и бывших клиентов. Служебные организации исключены. */
export async function careDirectoryTx(tx: Tx) {
  const rows = await tx.select({id:organizations.orgId, server:organizations.serverId, company:organizations.externalCompanyId})
    .from(organizations).where(eq(organizations.kind,'client'));
  const directory = new Map<string,string>();
  for (const r of rows) if (r.server && r.company) directory.set(r.server + '/' + r.company, r.id);
  return directory;
}

/** RET1. Рабочий список ограничен действующими организациями клиентов из пилота. */
export async function careOrgsTx(tx: Tx, ids: readonly string[]) {
  if (!ids.length) return [];
  const rows = await tx
    .select({ orgId: organizations.orgId, name: organizations.name, category: organizations.category, kind: organizations.kind, state: organizations.state, since: organizations.createdOn, externalCompanyId: organizations.externalCompanyId })
    .from(organizations)
    .where(inArray(organizations.orgId, [...ids]));
  return rows.filter((row) => row.kind === 'client' && row.state === 'active');
}

/** Название и категория организаций в транзакции сотрудника или системы: условия правил и пробный прогон. */
export async function orgFactsTx(tx: Tx, orgIds: readonly string[]): Promise<Map<string, OrgFacts>> {
  const ids = [...new Set(orgIds)];
  if (ids.length === 0) return new Map();
  const rows = await tx.select({ orgId: organizations.orgId, name: organizations.name, category: organizations.category }).from(organizations).where(inArray(organizations.orgId, ids));
  return new Map(rows.map((row) => [row.orgId, { name: row.name, category: row.category }]));
}

/**
 * Организации, по обращениям которых AI-сотрудник получает события (веха M8b, решения 6 и 26): клиенты с включённой
 * AI-обработкой, без служебной "Неопознанные". Категория для тела события; названия в результате нет.
 */
export async function agentEventOrgsTx(tx: Tx, orgIds: readonly string[]): Promise<Map<string, { category: 'A' | 'B' | 'C' | 'D' | null }>> {
  const ids = [...new Set(orgIds)];
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ orgId: organizations.orgId, category: organizations.category, kind: organizations.kind, isAiEnabled: organizations.isAiEnabled })
    .from(organizations)
    .where(inArray(organizations.orgId, ids));
  return new Map(rows.filter((row) => row.kind === 'client' && row.isAiEnabled && row.orgId !== SERVICE_ORG_ID).map((row) => [row.orgId, { category: row.category }]));
}
