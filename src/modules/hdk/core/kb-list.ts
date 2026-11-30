import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { type ArticleStatus, type ArticleType, KB_LIST_LIMIT, type TranslationStatus } from '../pref';
import { type FlowListColumns, flowListColumns, flowListSelectSql, type FlowListSqlRow, needsVerificationSql } from './flow-list';

// Модуль hdk, слой core: список статей базы знаний /agent/kb внутри withActor (веха K1, задача 9; ТЗ 18.9 "Список
// статей"; решение 18 плана K1). Какие статьи видны, решают политики hdk_articles (уровень 1 в пространстве статьи):
// запрос фильтров видимости не добавляет.

export type KbListFilters = {
  spaceId?: string;
  /** Раздел и все вложенные в него разделы. */
  sectionId?: string;
  type?: ArticleType;
  /** Есть версия на этом языке. */
  locale?: Locale;
  ownerId?: string;
  /** Часть заголовка любой версии без учёта регистра. */
  q?: string;
  /** Веха K2: "Требуют проверки" (пометка актуальности у действующей статьи). */
  needsVerification?: boolean;
};

export type KbListRow = FlowListColumns & {
  articleId: string;
  number: number;
  title: string;
  type: ArticleType;
  status: ArticleStatus;
  spaceId: string;
  sectionId: string | null;
  originalLocale: Locale;
  ownerId: string | null;
  helpedCount: number;
  notHelpedCount: number;
  updatedOn: Date;
  /** Есть черновик языка оригинала (веха K2: метка "есть изменения" рядом с состоянием). */
  hasDraft: boolean;
  /** Строки языков статьи: версии черновика и опубликованной и статус перевода. */
  languages: { locale: Locale; published: boolean; draft: boolean; status: TranslationStatus }[];
};

export async function kbListTx(tx: Tx, filters: KbListFilters): Promise<KbListRow[]> {
  const where = [sql`true`];
  if (filters.spaceId) where.push(sql`a.space_id = ${filters.spaceId}::uuid`);
  if (filters.sectionId)
    where.push(sql`a.section_id in (
      with recursive tree as (select s.section_id from hdk_sections s where s.section_id = ${filters.sectionId}::uuid
                              union all select c.section_id from hdk_sections c join tree on c.parent_id = tree.section_id)
      select section_id from tree)`);
  if (filters.type) where.push(sql`a.type = ${filters.type}`);
  if (filters.locale) where.push(sql`exists (select 1 from hdk_article_versions v where v.article_id = a.article_id and v.locale = ${filters.locale})`);
  if (filters.ownerId) where.push(sql`a.owner_id = ${filters.ownerId}::uuid`);
  if (filters.needsVerification) where.push(needsVerificationSql);
  if (filters.q) where.push(sql`exists (select 1 from hdk_article_versions v where v.article_id = a.article_id and strpos(lower(v.title), lower(${filters.q})) > 0)`);
  const result = await tx.execute<{
    article_id: string;
    number: string;
    title: string;
    type: ArticleType;
    status: ArticleStatus;
    space_id: string;
    section_id: string | null;
    original_locale: Locale;
    owner_id: string | null;
    helped_count: number;
    not_helped_count: number;
    updated_on: Date;
    languages: { locale: Locale; published: boolean; draft: boolean; status: TranslationStatus }[] | null;
    has_draft: boolean;
  } & FlowListSqlRow>(sql`
    select a.article_id, a.number, coalesce(nullif(d.title, ''), p.title, '') as title, a.type, a.status, a.space_id, a.section_id,
           a.original_locale, a.owner_id, a.helped_count, a.not_helped_count,
           greatest(a.modified_on, coalesce(d.modified_on, a.modified_on), coalesce(p.modified_on, a.modified_on)) as updated_on,
           (select jsonb_agg(jsonb_build_object('locale', t.locale, 'published', t.published_version_id is not null,
                                                'draft', t.draft_version_id is not null, 'status', t.status))
              from hdk_article_translations t where t.article_id = a.article_id) as languages,
           d.version_id is not null as has_draft, ${flowListSelectSql}
      from hdk_articles a
      left join hdk_article_versions d on d.article_id = a.article_id and d.locale = a.original_locale and d.state = 'draft'
      left join hdk_article_versions p on p.article_id = a.article_id and p.locale = a.original_locale and p.state = 'published'
     where ${sql.join(where, sql` and `)}
     order by updated_on desc, a.number desc
     limit ${KB_LIST_LIMIT}`);
  return result.rows.map((row) => ({
    articleId: row.article_id,
    number: Number(row.number),
    title: row.title,
    type: row.type,
    status: row.status,
    spaceId: row.space_id,
    sectionId: row.section_id,
    originalLocale: row.original_locale,
    ownerId: row.owner_id,
    helpedCount: Number(row.helped_count),
    notHelpedCount: Number(row.not_helped_count),
    updatedOn: new Date(row.updated_on),
    languages: row.languages ?? [],
    hasDraft: row.has_draft,
    ...flowListColumns(row),
  }));
}
