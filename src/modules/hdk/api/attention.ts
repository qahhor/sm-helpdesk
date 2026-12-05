import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { HdkError } from '../error';
import {
  ATTENTION_AFTER_READING_DAYS,
  ATTENTION_AFTER_READING_MIN,
  ATTENTION_AFTER_READING_PERCENT,
  ATTENTION_LIST_MAX,
  ATTENTION_NO_VIEWS_DAYS,
  ATTENTION_REASONS,
  type AttentionReason,
  REVIEW_MIN_OUTCOMES,
  REVIEW_NOT_HELPED_PERCENT,
  SPACE_CODE_PATTERN,
} from '../pref';

// Модуль hdk, слой api: "Статьи, требующие внимания" (веха K8, часть 2а, поток А, задача 5; ТЗ KB-53; план K8-2,
// решения 8, 9; решение 0259). Отдельной таблицы нет: список собирается одним запросом по признакам, которые уже есть
// (пометка "требует проверки", счётчики исходов, замечания проверки качества, проверка ссылок, устаревший перевод), и
// двум новым по показателям (обращения после чтения, нет просмотров). Работает от актора сотрудника: политики отдают
// статьи пространств с уровнем 1, запрос оставляет только пространства с уровнем 2. Кеша нет.

export { ATTENTION_REASONS, type AttentionReason } from '../pref';

export type AttentionRow = {
  articleId: string;
  number: number;
  title: string;
  locale: Locale;
  spaceId: string;
  ownerId: string | null;
  reasons: AttentionReason[];
  modifiedOn: Date;
};

const listInput = z.strictObject({
  spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional(),
  mine: z.boolean().optional(),
  reason: z.enum(ATTENTION_REASONS).optional(),
});

type Raw = { article_id: string; number: string; title: string; locale: Locale; space_id: string; owner_id: string | null; modified_on: Date | string } & Record<AttentionReason, boolean>;

/**
 * Список статей с причинами: одна строка на статью, сортировка по числу причин и дате изменения. Фильтры: код
 * пространства, "мои" (я владелец), причина. Сотрудник без уровня 2 в пространстве статьи её не видит.
 */
export async function listAttention(ctx: StaffContext, input: unknown): Promise<AttentionRow[]> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const parsed = listInput.safeParse(input ?? {});
  if (!parsed.success) throw new HdkError('invalid_input');
  const { spaceCode, mine, reason } = parsed.data;
  const userId = ctx.actor.userId;
  const rows = await withActor(ctx.actor, (tx) =>
    tx.execute<Raw>(sql`
      with suggest as (
        select x.id as article_id,
               count(*) as shown,
               count(*) filter (where e.outcome = 'ticket_created' and x.id = any(e.opened_article_ids)) as after
          from hdk_deflection_events e
          cross join lateral unnest(e.shown_article_ids) as x(id)
         where e.created_on > now() - make_interval(days => ${ATTENTION_AFTER_READING_DAYS})
         group by x.id
      ),
      tracking as (
        select exists (select 1 from hdk_article_views v where v.day <= (now() at time zone 'UTC')::date - ${ATTENTION_NO_VIEWS_DAYS}::int) as started
      ),
      flags as (
        select a.article_id, a.number, a.space_id, a.owner_id, a.original_locale as locale, a.modified_on,
               coalesce((select p.title from hdk_published p where p.article_id = a.article_id and p.locale = a.original_locale limit 1),
                        (select v.title from hdk_article_versions v where v.article_id = a.article_id and v.locale = a.original_locale order by v.number desc limit 1), '') as title,
               a.needs_review_reason is not null as needs_review,
               (a.helped_count + a.not_helped_count >= ${REVIEW_MIN_OUTCOMES}
                and a.not_helped_count * 100 > ${REVIEW_NOT_HELPED_PERCENT} * (a.helped_count + a.not_helped_count)) as bad_outcomes,
               exists (select 1 from hdk_quality_findings q where q.article_id = a.article_id and q.status = 'open') as quality,
               exists (select 1 from hdk_link_checks l where l.article_id = a.article_id and l.state = 'broken') as broken_links,
               exists (select 1 from hdk_published p where p.article_id = a.article_id and p.is_outdated) as outdated_translation,
               coalesce(s.after >= ${ATTENTION_AFTER_READING_MIN} and s.after * 100 >= ${ATTENTION_AFTER_READING_PERCENT} * s.shown, false) as tickets_after_reading,
               ((select t.started from tracking t)
                and exists (select 1 from hdk_published p where p.article_id = a.article_id)
                and (select min(p.published_on) from hdk_published p where p.article_id = a.article_id) < now() - make_interval(days => ${ATTENTION_NO_VIEWS_DAYS})
                and not exists (select 1 from hdk_article_views v where v.article_id = a.article_id
                                 and v.day > (now() at time zone 'UTC')::date - ${ATTENTION_NO_VIEWS_DAYS}::int)) as no_views
          from hdk_articles a
          left join suggest s on s.article_id = a.article_id
         where a.status = 'active'
           and app.kb_level(a.space_id) >= 2
           ${spaceCode ? sql`and exists (select 1 from hdk_spaces sp where sp.space_id = a.space_id and sp.code = ${spaceCode})` : sql``}
           ${mine ? sql`and a.owner_id = ${userId}::uuid` : sql``}
      )
      select * from flags
       where (needs_review or bad_outcomes or quality or broken_links or outdated_translation or tickets_after_reading or no_views)
         ${reason ? sql`and ${sql.identifier(reason)}` : sql``}
       order by (needs_review::int + bad_outcomes::int + quality::int + broken_links::int + outdated_translation::int + tickets_after_reading::int + no_views::int) desc,
                modified_on desc, number
       limit ${ATTENTION_LIST_MAX}`),
  );
  return rows.rows.map((row) => ({
    articleId: row.article_id,
    number: Number(row.number),
    title: row.title,
    locale: row.locale,
    spaceId: row.space_id,
    ownerId: row.owner_id,
    reasons: ATTENTION_REASONS.filter((name) => row[name] === true),
    modifiedOn: new Date(row.modified_on),
  }));
}
