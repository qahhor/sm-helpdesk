import 'server-only';
import { and,eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffMember, staffDirectoryTx } from '../core/staff-lookup';
import { SERVICE_ORG_ID } from '../pref';
import { organizations, memberships } from '../schema';

/** Проверка пар из CSV одной выборкой в пределах доступных организаций. */
export async function callMembersTx(tx:Tx,orgIds:string[],people:string[]){
  if(!orgIds.length||!people.length)return new Set<string>();
  const rows=await tx.select({orgId:memberships.orgId,userId:memberships.userId}).from(memberships)
    .where(and(inArray(memberships.orgId,orgIds),inArray(memberships.userId,people),eq(memberships.state,'active')));
  return new Set(rows.map(r=>r.orgId+'/'+r.userId));
}

// Модуль hdu, слой api: то, что берёт у идентичности модуль правил автоматизации (hdw; план M8, задача 3).
// Узкий файл: его тянет фоновый процесс. Сотрудников читает система под ролью hub_auth (таблица сотрудников
// закрыта для hub_app), организации читаются в транзакции вызывающего под политикой для сотрудников и системы.

export type { StaffMember } from '../core/staff-lookup';

/** Действующие сотрудники-люди с именами и ролями: исполнители, получатели уведомлений, распределение по кругу. */
export function staffRoster(userId?: string): Promise<StaffMember[]> {
  return staffDirectoryTx({ writersOnly: false, userId });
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
