import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import { SERVICE_ORG_ID } from '../pref';

export function verifiedAuthor(org: SQL, author: SQL) {
  return sql`${org} <> ${SERVICE_ORG_ID}::uuid and exists (
    select 1 from hdu_memberships m where m.user_id=${author} and m.org_id=${org}
    and m.state='active' and m.source in ('smartup','invite','staff'))`;
}
