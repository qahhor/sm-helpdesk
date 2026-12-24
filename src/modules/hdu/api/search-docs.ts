import 'server-only';
import { nameCodes } from '@/lib/search';
import { asc, gt, inArray, sql } from 'drizzle-orm';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { withIdentity } from '@/db/with-identity';
import { foldText, type SearchDocument } from '@/modules/hdc/api';
import { authUser } from '../auth-schema';
import { organizations } from '../schema';

// Модуль hdu, слой api: документы справочников для индекса поиска сотрудника (план W6, решение 1). Коллекции
// hub_orgs и hub_people видит только ключ сотрудника. Адреса почты и телефоны не попадают никуда: поиск по адресу
// остаётся в PostgreSQL (таблицы идентичности под hub_auth). Имена людей читаются через withIdentity под системным
// актором (разрешённое исключение CLAUDE.md: таблицы идентичности).

const micros = sql<string>`(extract(epoch from ${organizations.modifiedOn}) * 1000000)::bigint::text`;

export async function buildOrgDocs(system: SystemActor, orgIds: readonly string[]): Promise<Map<string, SearchDocument[]>> {
  const out = new Map<string, SearchDocument[]>(orgIds.map((id) => [id, []]));
  if (orgIds.length === 0) return out;
  const rows = await withActor(system, (tx) =>
    tx
      .select({ orgId: organizations.orgId, name: organizations.name, inn: organizations.inn, external: organizations.externalCompanyId, state: organizations.state, kind: organizations.kind, version: micros })
      .from(organizations)
      .where(inArray(organizations.orgId, [...orgIds])),
  );
  for (const row of rows)
    out.set(row.orgId, [
      {
        id: row.orgId,
        name: row.name,
        name_fold: foldText(row.name),
        name_codes: nameCodes(row.name).join(' '),
        ...(row.inn ? { inn: row.inn } : {}),
        ...(row.external ? { external_company_id: row.external } : {}),
        state: row.state,
        kind: row.kind,
        version: Number(row.version),
      },
    ]);
  return out;
}

export async function pageOrgIds(system: SystemActor, after: string | null, limit: number): Promise<string[]> {
  const rows = await withActor(system, (tx) =>
    tx.select({ id: organizations.orgId }).from(organizations).where(after ? gt(organizations.orgId, after) : undefined).orderBy(asc(organizations.orgId)).limit(limit),
  );
  return rows.map((r) => r.id);
}

/**
 * Человек в справочнике сотрудника: только имя (минимум данных, замечание M1 независимой проверки W6). Участие в
 * организациях и признак сотрудника поиску не нужны: найденные идентификаторы дальше отбирает PostgreSQL.
 */
export async function buildPersonDocs(system: SystemActor, userIds: readonly string[]): Promise<Map<string, SearchDocument[]>> {
  const out = new Map<string, SearchDocument[]>(userIds.map((id) => [id, []]));
  const ids = userIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (ids.length === 0) return out;
  const users = await withIdentity(system, (tx) =>
    tx
      .select({ id: authUser.id, name: authUser.name, version: sql<string>`(extract(epoch from ${authUser.updatedAt}) * 1000000)::bigint::text` })
      .from(authUser)
      .where(inArray(authUser.id, ids)),
  );
  for (const user of users) out.set(user.id, [{ id: user.id, name: user.name, name_fold: foldText(user.name), name_codes: nameCodes(user.name).join(' '), version: Number(user.version) }]);
  return out;
}

export async function pagePersonIds(system: SystemActor, after: string | null, limit: number): Promise<string[]> {
  const rows = await withIdentity(system, (tx) =>
    tx.select({ id: authUser.id }).from(authUser).where(after ? gt(authUser.id, after) : undefined).orderBy(asc(authUser.id)).limit(limit),
  );
  return rows.map((r) => r.id);
}
