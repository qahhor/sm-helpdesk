import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';

export async function releaseIdeaSourcesTx(tx: Tx, locale: Locale, numbers?: number[]) {
  if (numbers && !numbers.length) return [];
  const { rows } = await tx.execute<{ number: number; title: string; moduleId: string | null }>(sql`
    select i.number::int as number, t.title, i.module_id as "moduleId" from hdi_ideas i
    cross join lateral (select t.title from hdi_idea_translations t where t.idea_id=i.idea_id
      and t.status not in ('outdated','rejected') order by (t.locale=${locale}) desc, (t.locale=i.original_locale) desc, t.locale limit 1) t
    where i.published_on is not null and i.status = 'in_development'
      ${numbers ? sql`and i.number in (${sql.join(numbers.map((n) => sql`${n}`), sql`,`)})` : sql``}
    order by i.number desc limit 100`);
  return rows;
}
