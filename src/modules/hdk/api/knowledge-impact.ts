import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { KB_LEVELS } from '../pref';

// Тот же сеанс и номер, организация и автор. Показ без открытия не даёт связи.
// После создания обращения открытые статьи в сеанс уже не дописываются.
export const openedInSuggestion = sql`select d.ticket_id,d.org_id,d.user_id,d.created_on,a.id
  from hdk_deflection_events d cross join lateral unnest(d.opened_article_ids) a(id)
  where d.outcome='ticket_created' and a.id=any(d.shown_article_ids)`;

export type ImpactArticle = {
  id: string; number: number; title: string; locale: Locale; languages: Partial<Record<Locale, 'ready'|'outdated'|'machine'>>;
};

// Действующие клиентские публикации, доступные для разбора. На историческую редакцию ссылка не указывает.
export async function impactArticles(tx: Tx, ids: string[], numbers: number[], locale: Locale) {
  if (!ids.length && !numbers.length) return [];
  const result = await tx.execute<ImpactArticle>(sql`
    select a.article_id id, a.number::bigint as number,
      (array_agg(p.title order by p.locale=${locale} desc,p.locale=a.original_locale desc,p.locale))[1] title,
      (array_agg(p.locale order by p.locale=${locale} desc,p.locale=a.original_locale desc,p.locale))[1] locale,
      jsonb_object_agg(p.locale,case when p.is_outdated then 'outdated' when p.is_machine then 'machine' else 'ready' end) languages
    from hdk_articles a join hdk_published p using(article_id)
    where (a.article_id=any(${sql.param(ids)}::uuid[]) or a.number=any(${sql.param(numbers)}::bigint[]))
      and a.status='active' and a.audience<>'internal' and p.audience<>'internal'
      and app.kb_level(a.space_id)>=${KB_LEVELS.author}
    group by a.article_id,a.number`);
  return result.rows.map(row => ({ ...row, number: Number(row.number) }));
}
