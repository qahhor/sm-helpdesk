import 'server-only';
import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { type StaffActor, withActor } from '@/db/with-actor';
import { memberships, organizations, servers } from '../schema';
import { organizationMatch } from './orgs';

type Selection = {
  query: string;
  state: 'all' | 'active' | 'passive';
  category?: 'A' | 'B' | 'C' | 'D' | 'none';
  server?: string;
  people?: 'with' | 'empty' | 'noAdmin';
  sort: 'name' | 'reverse' | 'members';
  limit: number;
  offset: number;
};

// Только поля списка. Счётчики состояний учитывают все остальные фильтры, включая отбор по участникам.
export async function organizationList(actor: StaffActor, input: Selection, searchTooShort: boolean) {
  const match = searchTooShort ? undefined : await organizationMatch(actor, input.query);
  return withActor(actor, async (tx) => {
    const serverOptions = await tx.selectDistinct({ id: servers.serverId, name: servers.name })
      .from(servers).innerJoin(organizations, eq(organizations.serverId, servers.serverId))
      .where(eq(organizations.kind, 'client')).orderBy(asc(servers.name), asc(servers.serverId));
    if (searchTooShort) return { servers: serverOptions, items: [], counts: { all: 0, active: 0, passive: 0 }, searchTooShort };
    const people = tx.select({
      orgId: memberships.orgId,
      size: sql<number>`count(*)::int`.as('member_count'),
      admin: sql<boolean>`bool_or(${memberships.role} = 'client_admin')`.as('has_admin'),
    }).from(memberships).where(eq(memberships.state, 'active')).groupBy(memberships.orgId).as('people');
    const memberCount = sql<number>`coalesce(${people.size}, 0)`;
    const filter = and(
      eq(organizations.kind, 'client'),
      match,
      input.server ? eq(organizations.serverId, input.server) : undefined,
      input.category === 'none' ? isNull(organizations.category) : input.category ? eq(organizations.category, input.category) : undefined,
      input.people === 'empty' ? isNull(people.orgId)
        : input.people === 'with' ? gt(people.size, 0)
          : input.people === 'noAdmin' ? eq(people.admin, false) : undefined,
    );
    // Для обычного подсчёта нет необходимости читать участников.
    const totals = tx.select({
      all: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where ${organizations.state} = 'active')::int`,
      passive: sql<number>`count(*) filter (where ${organizations.state} = 'passive')::int`,
    }).from(organizations);
    const [counts] = await (input.people ? totals.leftJoin(people, eq(people.orgId, organizations.orgId)) : totals).where(filter);
    const items = await tx.select({
      orgId: organizations.orgId,
      name: organizations.name,
      companyId: organizations.externalCompanyId,
      inn: organizations.inn,
      category: organizations.category,
      serverName: servers.name,
      state: organizations.state,
      memberCount,
      hasAdmin: sql<boolean>`coalesce(${people.admin}, false)`,
    }).from(organizations)
      .innerJoin(servers, eq(organizations.serverId, servers.serverId))
      .leftJoin(people, eq(people.orgId, organizations.orgId))
      .where(and(filter, input.state === 'all' ? undefined : eq(organizations.state, input.state)))
      .orderBy(
        ...(input.sort === 'members' ? [desc(memberCount)] : []),
        input.sort === 'reverse' ? desc(organizations.name) : asc(organizations.name),
        asc(organizations.orgId),
      ).limit(input.limit).offset(input.offset);
    return { items, counts: counts!, servers: serverOptions, searchTooShort };
  });
}
