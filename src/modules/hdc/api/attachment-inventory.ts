import 'server-only';
import { type SQL, sql } from 'drizzle-orm';
import { withActor, type SystemActor } from '@/db/with-actor';

// Одна команда PostgreSQL даёт один снимок с действующими политиками RLS.
// Файлы статей до 0150 уже перенесены в hdk_media. Внешние ссылки АТС,
// производные выгрузки и произвольные объекты бакета в опись не попадают.
export async function attachmentInventory(actor: SystemActor, sources: { tickets: SQL; ideas: SQL; media: SQL }) {
  if (actor.type !== 'system' || actor.job !== 'cli') throw new Error('Нужен системный запуск консоли');
  return withActor(actor, async tx => {
    const result = await tx.execute<{ inventory: unknown }>(sql`
      with items(kind, scope, id, key, mime, size, sha256) as (
        ${sources.tickets} union all ${sources.ideas} union all ${sources.media}
      )
      select json_build_object(
        'at', to_char(statement_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'lsn', pg_current_wal_insert_lsn()::text,
        'entries', coalesce(json_agg(items order by kind, scope, id), '[]'::json)
      ) as inventory from items
    `);
    if (!result.rows[0]?.inventory) throw new Error('База не вернула опись');
    return result.rows[0].inventory;
  });
}
