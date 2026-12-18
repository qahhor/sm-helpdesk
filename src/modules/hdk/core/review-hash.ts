import 'server-only';
import { sql } from 'drizzle-orm';

export const publicationHash = sql`md5(jsonb_build_array(p.version_id,p.title,p.doc,p.audience,p.locale,p.product_version,p.summary,p.is_machine,p.is_outdated)::text)`;
