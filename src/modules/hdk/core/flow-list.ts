import 'server-only';
import { sql } from 'drizzle-orm';
import { KB_DAY_TIME_ZONE, type NeedsReviewReason, type VersionState } from '../pref';

// Модуль hdk, слой core: столбцы согласования и актуальности в списках статей (веха K2, задача 7, поток Д; ТЗ 18.9
// "Список статей", строки 4518-4532: "Состояние", "Проверена до", фильтр "Требуют проверки"; KB-20, KB-21). Одно правило
// для /agent/kb (kbListTx) и списка решений (listArticlesTx): строки берут видимость у политик hdk_articles и
// hdk_article_versions, фрагменты фильтров видимости не добавляют. Псевдоним статьи в запросе: a.

/** Состояние строки списка: рабочая версия языка оригинала, иначе опубликованная, иначе черновик. */
export type FlowListState = Extract<VersionState, 'draft' | 'in_review' | 'approved' | 'scheduled' | 'published'>;

/**
 * Состояние версии языка оригинала для столбца "Состояние": версия на проверке, утверждённая или запланированная важнее
 * опубликованной (она скоро её сменит); черновик поверх опубликованной показан меткой "есть изменения", а состояние
 * остаётся "опубликована". Нет ни одной: черновик.
 */
export const flowStateSql = sql<FlowListState>`coalesce(
  (select v.state from hdk_article_versions v
    where v.article_id = a.article_id and v.locale = a.original_locale and v.state in ('scheduled', 'approved', 'in_review')
    order by case v.state when 'scheduled' then 1 when 'approved' then 2 else 3 end limit 1),
  (select 'published' from hdk_article_versions v where v.article_id = a.article_id and v.locale = a.original_locale and v.state = 'published' limit 1),
  'draft')`;

/** "Проверена до" датой без времени (KB-21) и пометка "требует проверки" с причиной. */
export const verifiedUntilSql = sql<string | null>`a.verified_until::text`;
export const verificationReasonSql = sql<NeedsReviewReason | null>`a.needs_review_reason`;
/** Срок прошёл по дню Ташкента (как считает задача kb.freshness): список пишет "просрочено", а не дату. */
export const verifiedExpiredSql = sql<boolean>`coalesce(a.verified_until < (now() at time zone ${KB_DAY_TIME_ZONE})::date, false)`;

/** Фильтр "Требуют проверки": действующая статья с пометкой актуальности. */
export const needsVerificationSql = sql`(a.status = 'active' and a.needs_review_reason is not null)`;

export type FlowListColumns = { flowState: FlowListState; verifiedUntil: string | null; verifiedExpired: boolean; verificationReason: NeedsReviewReason | null };
export type FlowListSqlRow = { flow_state: FlowListState; verified_until: string | null; verified_expired: boolean; verification_reason: NeedsReviewReason | null };

/** Все столбцы одним фрагментом выборки: псевдонимы совпадают с FlowListSqlRow. */
export const flowListSelectSql = sql`${flowStateSql} as flow_state, ${verifiedUntilSql} as verified_until, ${verifiedExpiredSql} as verified_expired,
           ${verificationReasonSql} as verification_reason`;

export const flowListColumns = (row: FlowListSqlRow): FlowListColumns => ({
  flowState: row.flow_state,
  verifiedUntil: row.verified_until,
  verifiedExpired: row.verified_expired === true,
  verificationReason: row.verification_reason,
});
