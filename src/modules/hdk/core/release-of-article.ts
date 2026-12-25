import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';

/** Последний видимый актору выпуск, пункт которого ссылается на статью (план HDK3, Г3; DOC1-8). */
export async function releaseOfArticleTx(tx: Tx, articleId: string): Promise<string | null> {
  const rows = await tx.execute<{ version: string }>(sql`
    select r.version from hdk_releases r join hdk_release_items i using (release_id)
     where i.article_id = ${articleId}::uuid and r.status = 'published'
       and exists (select 1 from hdk_release_translations t where t.release_id = r.release_id and btrim(t.title) <> '')
     order by r.released_at desc, r.release_id desc limit 1`);
  return rows.rows[0]?.version ?? null;
}
