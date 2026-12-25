import 'server-only';
import { searchable } from '@/modules/hdc/pref';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { containsText } from '@/db/contains';
import { searchText } from '@/db/search';
import { type StaffActor, withActor } from '@/db/with-actor';
import { withIdentity } from '@/db/with-identity';
import { compileSearch, SOUND_RANK } from '@/lib/search';
import { authUser } from '../auth-schema';
import { uuidInput } from '../input';
import { organizations, servers, staff, staffAway } from '../schema';
import { TIME_ZONE } from '@/i18n/locales';
import { isSyntheticEmail } from '../util';
import { directoryOrgIds, directoryPersonIds } from './directory-search';

// Модуль hdu, слой core: поиск организаций и людей для рабочего места (FR-AG-10; план M3, задача 5).
// Организации читаются под актором сотрудника. Имена и адреса лежат в таблицах идентичности: их читает
// withIdentity под ролью hub_auth (разрешённое исключение CLAUDE.md), и только для сотрудника.


/** Организации по названию или ИНН: Typesense с опечатками и свёрткой (план W6), иначе подбор по имени и точным реквизитам в SQL. */
export async function findOrgIdsTx(actor: StaffActor, query: string, original = false): Promise<string[]> {
  if (!searchable(query)) return [];
  const found = original ? null : await directoryOrgIds(actor, query);
  if (found && !found.truncated && found.ids.length) return found.ids;
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ orgId: organizations.orgId })
      .from(organizations)
      .where(or(searchText(organizations.name, query, original ? 'literal' : 'name'), containsText(organizations.inn, query))),
  );
  return rows.map((row) => row.orgId);
}

// Свёртка объединяет одинаковые соседние буквы. Если между ними пропущена
// согласная, в свёрнутом слове уже две правки. Проверяем только такие разрывы.
// У слов от пяти букв хотя бы одна половина подходит для индекса триграмм.
function repeatedLetterMatch(query: string) {
  const term = query.toLowerCase();
  if (!/^[a-zа-яёўғқҳõğşç]{5,64}$/u.test(term)) return undefined;
  const gaps = [];
  for (let i = 1; i < term.length; i++) {
    if (term[i] !== term[i - 1]) continue;
    gaps.push(and(containsText(authUser.name, term.slice(0, i)), containsText(authUser.name, term.slice(i))));
  }
  const candidate = or(...gaps);
  if (!candidate) return undefined;
  // Внешнее условие доступно индексу. CASE не даёт планировщику запустить
  // дорогую проверку раньше отбора двух частей имени.
  return and(candidate, sql`case when length(${authUser.name}) <= 512 and ${candidate}
    then app.srch_typo(${authUser.name}, ${term}) else false end`);
}

/** Люди по имени или подтверждённому адресу. Адреса и проверка ID остаются в PostgreSQL. */
export async function findUserIdsTx(actor: StaffActor, query: string, original = false): Promise<string[]> {
  if (!searchable(query)) return [];
  const found = original || query.includes('@') ? null : await directoryPersonIds(actor, query);
  const byName = found && !found.truncated ? found.ids.filter(id => uuidInput.safeParse(id).success) : [];
  const gap = original ? undefined : repeatedLetterMatch(query);
  const names = byName.length
    ? or(sql`${authUser.id} = any(${sql.param(byName)}::uuid[])`, gap)!
    : searchText(authUser.name, query, original ? 'literal' : 'name');
  const email = and(eq(authUser.emailVerified, true), containsText(authUser.email, query))!;
  const rows = await withIdentity(actor, (tx) =>
    tx
      .select({
        id: authUser.id,
        byName: names,
        exact: sql<boolean>`lower(${authUser.name}) = lower(${query})`,
        name: gap ? authUser.name : sql<null>`null`,
        email: sql<string | null>`case when ${email} then ${authUser.email} end`,
      })
      .from(authUser)
      .where(or(names, email)),
  );
  // Добавленная опечатка выше фонетики. Внутри группы сохраняем порядок индекса.
  const rank = gap ? compileSearch(query, 'name') : null;
  const indexed = new Map(byName.map((id, i) => [id, i]));
  return rows.filter(row => row.byName || (row.email && !isSyntheticEmail(row.email)))
    .map(row => ({
      id: row.id,
      score: row.exact ? -1 : (rank && row.name ? rank(row.name) : null) ?? SOUND_RANK + 1,
      position: indexed.get(row.id) ?? indexed.size,
    }))
    .sort((a, b) => a.score - b.score || a.position - b.position || a.id.localeCompare(b.id))
    .map(row => row.id);
}

export type OrgSummary = { orgId: string; name: string; inn: string | null; category: 'A' | 'B' | 'C' | 'D' | null; serverName: string; smartupVersion: string | null };

/** Названия, ИНН, категория, сервер и версия Smartup (ручная отметка, решение 0344) для списков и карточки обращения. */
export async function orgSummariesTx(actor: StaffActor, orgIds: string[]): Promise<Map<string, OrgSummary>> {
  if (orgIds.length === 0) return new Map();
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ orgId: organizations.orgId, name: organizations.name, inn: organizations.inn, category: organizations.category, serverName: servers.name, smartupVersion: organizations.smartupVersion })
      .from(organizations)
      .innerJoin(servers, eq(servers.serverId, organizations.serverId))
      .where(inArray(organizations.orgId, [...new Set(orgIds)])),
  );
  return new Map(rows.map((row) => [row.orgId, row]));
}

export type AssignableStaff = { userId: string; name: string; role: 'agent_l1' | 'agent_l2' | 'care' | 'admin' | 'sales' };
export type StaffMember = {
  userId: string;
  name: string;
  role: 'agent_l1' | 'agent_l2' | 'care' | 'product' | 'admin' | 'sales';
  /** "Не назначать мне до" (HDW1, Ж): последний день отсутствия, если он ещё не прошёл; иначе null. */
  awayUntil: string | null;
  /** Руководитель линии (FR-SLA-06): получает нарушения сроков и закрытие задач разработки без исполнителя. */
  isLead: boolean;
};

/**
 * Действующие сотрудники с именами. Таблицу сотрудников читает только hub_auth, поэтому список берёт система,
 * а показывается он любому сотруднику. writersOnly: без роли product (ТЗ 5.2), на неё нельзя назначить.
 */
export async function staffDirectoryTx(opts: { writersOnly: boolean; userId?: string }): Promise<StaffMember[]> {
  // Продажи ведут обращения линии продаж (EXT1-5, решение 0348): их можно назначить, но только на эту линию.
  const roles: StaffMember['role'][] = opts.writersOnly ? ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] : ['agent_l1', 'agent_l2', 'care', 'product', 'admin', 'sales'];
  const rows = await withIdentity({ type: 'system', job: 'identity.staff-directory', wide: 'portal' }, (tx) =>
    tx
      .select({
        userId: staff.userId,
        name: authUser.name,
        role: staff.role,
        isLead: staff.isLead,
        // Отметка действует по свой последний день включительно, день по поясу портала.
        awayUntil: sql<string | null>`case when ${staffAway.awayUntil} >= (now() at time zone ${TIME_ZONE})::date then ${staffAway.awayUntil}::text end`,
      })
      .from(staff)
      .innerJoin(authUser, eq(authUser.id, staff.userId))
      .leftJoin(staffAway, eq(staffAway.userId, staff.userId))
      .where(and(eq(staff.state, 'active'), inArray(staff.role, roles), opts.userId ? eq(staff.userId, opts.userId) : undefined))
      .orderBy(asc(authUser.name)),
  );
  // Условие на роли выше отсекает служебные учётные записи AI-сотрудников.
  return rows as StaffMember[];
}

/** Заблокированные сотрудники: их открытые обращения снимает минутная задача (HDT2, Б22; решение 0678). */
export async function blockedStaffIdsTx(): Promise<string[]> {
  const rows = await withIdentity({ type: 'system', job: 'identity.staff-directory', wide: 'portal' }, (tx) =>
    tx.select({ userId: staff.userId }).from(staff).where(eq(staff.state, 'passive')).orderBy(asc(staff.userId)),
  );
  return rows.map((row) => row.userId);
}

/** Сотрудники, на которых можно назначить обращение: действующие, кроме роли product. */
export async function assignableStaffTx(): Promise<AssignableStaff[]> {
  return (await staffDirectoryTx({ writersOnly: true })) as AssignableStaff[];
}
