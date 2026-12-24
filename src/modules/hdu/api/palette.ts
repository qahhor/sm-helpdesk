import 'server-only';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { searchText } from '@/db/search';
import { withActor } from '@/db/with-actor';
import { PALETTE_MAX } from '@/lib/palette';
import { organizationMatch } from '../core/orgs';
import { parseInput } from '../input';
import { memberships, organizations, servers, userProfiles } from '../schema';
import { requireHumanStaff } from './scope';
import type { StaffContext } from './session';
import { findUserIds } from './staff-lookup';

export { paletteOrgScope } from '../core/directory-search';

const input = z.strictObject({
  q: z.string().max(PALETTE_MAX).trim().min(3),
  original: z.boolean().optional(),
  after: z.string().regex(/^\d{1,7}$/).optional(),
});
const PAGE = 30;

// Перечень карточек людей ограничен тем же членством, что и personForStaff.
// Почту сверяет прежний поиск подтверждённых адресов. В ответе только имя и организация.
export async function palettePeople(ctx: StaffContext, value: unknown) {
  requireHumanStaff(ctx);
  const { q, after, original } = parseInput(input, value);
  const offset = Number(after ?? 0);
  const ids = q.includes('@') ? await findUserIds(ctx, q, true) : null;
  const rows = await withActor(ctx.actor, tx => tx.select({
    userId: memberships.userId, name: userProfiles.name, orgId: memberships.orgId, orgName: organizations.name,
  }).from(memberships)
    .innerJoin(userProfiles, eq(userProfiles.userId, memberships.userId))
    .innerJoin(organizations, eq(organizations.orgId, memberships.orgId))
    .where(and(eq(memberships.state, 'active'), eq(organizations.state, 'active'),
      ids ? inArray(memberships.userId, ids) : searchText(userProfiles.name, q, original ? 'literal' : 'name')))
    .orderBy(desc(sql`lower(${userProfiles.name}) = lower(${q})`), asc(userProfiles.name),
      asc(organizations.name), asc(memberships.orgId), asc(memberships.userId))
    .limit(PAGE + 1).offset(offset));
  return { rows: rows.slice(0, PAGE), next: rows.length > PAGE ? String(offset + PAGE) : undefined };
}

// Тот же поиск организаций, что в реестре. Точные реквизиты и название поднимаем до LIMIT.
export async function paletteOrganizations(ctx: StaffContext, value: unknown) {
  requireHumanStaff(ctx);
  const { q, after, original } = parseInput(input, value);
  const offset = Number(after ?? 0);
  const match = await organizationMatch(ctx.actor, q, original);
  const exact = or(eq(organizations.inn, q), eq(organizations.externalCompanyId, q));
  const name = sql`lower(${organizations.name}) = lower(${q})`;
  const rows = await withActor(ctx.actor, tx => tx.select({
    orgId: organizations.orgId, name: organizations.name, serverName: servers.name,
    companyId: organizations.externalCompanyId, inn: organizations.inn,
  }).from(organizations)
    .innerJoin(servers, eq(servers.serverId, organizations.serverId))
    .where(and(eq(organizations.kind, 'client'), or(match, exact, name)))
    .orderBy(desc(sql`coalesce(${exact}, false)`), desc(name), asc(organizations.name), asc(organizations.orgId))
    .limit(PAGE + 1).offset(offset));
  return { rows: rows.slice(0, PAGE), next: rows.length > PAGE ? String(offset + PAGE) : undefined };
}
