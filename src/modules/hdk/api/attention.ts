import 'server-only';
import { type SQL, sql } from 'drizzle-orm';
import * as z from 'zod';
import { type SystemActor, withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { afterReadingFlaggedTx, utcDay } from '../core/metrics-daily';
import { HdkError } from '../error';
import {
  ATTENTION_AFTER_READING_DAYS,
  ATTENTION_AFTER_READING_MIN,
  ATTENTION_AFTER_READING_PERCENT,
  ATTENTION_LIST_MAX,
  ATTENTION_NO_VIEWS_DAYS,
  ATTENTION_REASONS,
  type AttentionReason,
  METRICS_LIVE_DAYS,
  REVIEW_MIN_OUTCOMES,
  REVIEW_NOT_HELPED_PERCENT,
  SPACE_CODE_PATTERN,
} from '../pref';

// Модуль hdk, слой api: "Статьи, требующие внимания" (веха K8, часть 2а, поток А, задача 5; ТЗ KB-53; план K8-2,
// решения 8, 9; решение 0259). Отдельной таблицы нет: список собирается одним запросом по признакам, которые уже есть
// (пометка "требует проверки", счётчики исходов, замечания проверки качества, проверка ссылок, устаревший перевод), и
// двум новым по показателям (обращения после чтения, нет просмотров). Статьи и признаки читает актор сотрудника (только
// пространства с уровнем 2), обращения после чтения считает система по своду показателей (план HDK2, М20, М23). Кеша нет.

export { ATTENTION_LIST_MAX, ATTENTION_REASONS, type AttentionReason } from '../pref';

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

const SYSTEM: SystemActor = { type: 'system', job: 'kb.attention' };
const uuidArray = (ids: readonly string[]): SQL => sql`ARRAY[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::uuid[]`;

type Raw = { article_id: string; number: string; title: string; locale: Locale; space_id: string; owner_id: string | null; modified_on: Date | string } & Record<AttentionReason, boolean>;

/**
 * Список статей с причинами: одна строка на статью, сортировка по числу причин и дате изменения. Фильтры: код
 * пространства, "мои" (я владелец), причина. Сотрудник без уровня 2 в пространстве статьи её не видит. Строк не больше
 * ATTENTION_LIST_MAX + 1: лишняя строка говорит странице, что список обрезан.
 */
export async function listAttention(ctx: StaffContext, input: unknown): Promise<AttentionRow[]> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const parsed = listInput.safeParse(input ?? {});
  if (!parsed.success) throw new HdkError('invalid_input');
  const { spaceCode, mine, reason } = parsed.data;
  const userId = ctx.actor.userId;
  // Обращения после чтения считает система по своду и живым событиям (решение 0259, уточнение 10; план HDK2, М20):
  // ограничительная политика исходов подсказки прятала бы сессии со статьями других пространств. В список сотрудника
  // идут только номера статей с признаком, его пространства отбирает запрос ниже.
  const now = new Date();
  const flagged = await withActor(SYSTEM, (tx) =>
    afterReadingFlaggedTx(tx, utcDay(now, ATTENTION_AFTER_READING_DAYS - 1), utcDay(now, METRICS_LIVE_DAYS), ATTENTION_AFTER_READING_MIN, ATTENTION_AFTER_READING_PERCENT),
  );
  // Статьи и признаки, которые видны по политикам: от актора сотрудника, только пространства с уровнем 2. Отбор по
  // причинам, порядок и предел считает база (план HDK2, М23): код получает не больше ATTENTION_LIST_MAX + 1 строк.
  const reasonCount = sql.join(
    ATTENTION_REASONS.map((name) => sql`${sql.identifier(name)}::int`),
    sql` + `,
  );
  const anyReason = sql.join(
    ATTENTION_REASONS.map((name) => sql`r.${sql.identifier(name)}`),
    sql` or `,
  );
  const rows = await withActor(ctx.actor, (tx) =>
    tx.execute<Raw>(sql`
      with tracking as (
        select exists (select 1 from hdk_article_views v where v.day <= (now() at time zone 'UTC')::date - ${ATTENTION_NO_VIEWS_DAYS}::int) as started
      ), flags as (
        select a.article_id, a.number, a.space_id, a.owner_id, a.original_locale as locale, a.modified_on,
               a.needs_review_reason is not null as needs_review,
               (a.helped_count + a.not_helped_count >= ${REVIEW_MIN_OUTCOMES}
                and a.not_helped_count * 100 > ${REVIEW_NOT_HELPED_PERCENT} * (a.helped_count + a.not_helped_count)) as bad_outcomes,
               exists (select 1 from hdk_quality_findings q where q.article_id = a.article_id and q.status = 'open') as quality,
               exists (select 1 from hdk_link_checks l where l.article_id = a.article_id and l.state = 'broken') as broken_links,
               exists (select 1 from hdk_published p where p.article_id = a.article_id and p.is_outdated) as outdated_translation,
               a.article_id = any(${uuidArray(flagged)}) as tickets_after_reading,
               -- Просмотры читателей: рабочее место сотрудника (правка автором) признак не гасит.
               ((select t.started from tracking t)
                and exists (select 1 from hdk_published p where p.article_id = a.article_id)
                and (select min(p.published_on) from hdk_published p where p.article_id = a.article_id) < now() - make_interval(days => ${ATTENTION_NO_VIEWS_DAYS})
                and not exists (select 1 from hdk_article_views v where v.article_id = a.article_id and v.zone <> 'agent'
                                 and v.day > (now() at time zone 'UTC')::date - ${ATTENTION_NO_VIEWS_DAYS}::int)) as no_views
          from hdk_articles a
         where a.status = 'active'
           and a.space_id = any((select app.kb_spaces(2))::uuid[])
           ${spaceCode ? sql`and exists (select 1 from hdk_spaces sp where sp.space_id = a.space_id and sp.code = ${spaceCode})` : sql``}
           ${mine ? sql`and a.owner_id = ${userId}::uuid` : sql``}
      )
      select r.*,
             coalesce((select p.title from hdk_published p where p.article_id = r.article_id and p.locale = r.locale limit 1),
                      (select v.title from hdk_article_versions v where v.article_id = r.article_id and v.locale = r.locale order by v.number desc limit 1), '') as title
        from flags r
       where (${anyReason})
         ${reason ? sql`and r.${sql.identifier(reason)}` : sql``}
       order by (${reasonCount}) desc, r.modified_on desc, r.number
       limit ${ATTENTION_LIST_MAX + 1}`),
  );
  const listed = rows.rows.map((row) => ({ row, reasons: ATTENTION_REASONS.filter((name) => row[name] === true) }));
  return listed.map(({ row, reasons }) => ({
    articleId: row.article_id,
    number: Number(row.number),
    title: row.title,
    locale: row.locale,
    spaceId: row.space_id,
    ownerId: row.owner_id,
    reasons,
    modifiedOn: new Date(row.modified_on),
  }));
}
