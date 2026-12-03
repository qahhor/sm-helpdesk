import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import type { DraftSourceBlock } from '@/modules/hda/api/kb-draft';
import { readerLocales } from './reader';

/** Только опубликованный редакционный текст выпуска. Номера, ссылки и тексты связанных материалов в выборку не входят. */
export async function releaseDraftSourceTx(tx: Tx, version: string, locale: Locale) {
  const langs = sql.param(readerLocales(locale));
  const { rows } = await tx.execute<{ audience: 'internal' | 'clients' | 'public'; title: string; summary: string; blocks: DraftSourceBlock[] }>(sql`
    select r.audience, t.title, t.intro as summary, coalesce((
      select jsonb_agg(jsonb_build_object('kind', i.kind, 'text', tr.text) order by i.position)
      from hdk_release_items i cross join lateral (
        select text from hdk_release_item_translations tr where tr.item_id=i.item_id
        order by array_position(${langs}::text[], tr.locale) limit 1
      ) tr where i.release_id=r.release_id
    ),'[]') as blocks
    from hdk_releases r cross join lateral (
      select title,intro from hdk_release_translations t where t.release_id=r.release_id and btrim(t.title) <> ''
      order by array_position(${langs}::text[], t.locale) limit 1
    ) t where r.status='published' and r.version=${version}`);
  return rows[0] ?? null;
}
