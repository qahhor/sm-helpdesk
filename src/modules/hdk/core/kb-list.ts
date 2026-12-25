import 'server-only';
import { searchText } from '@/db/search';
import { taskMatch } from './task-match';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { LOCALES } from '@/i18n/locales';
import { type ArticleStatus, type ArticleType, KB_LIST_LIMIT, type TranslationListKind, type TranslationStatus } from '../pref';
import { type FlowListColumns, flowListColumns, type FlowListSqlRow, needsVerificationSql, verificationReasonSql, verifiedExpiredSql, verifiedUntilSql } from './flow-list';
import { KB_LEVELS } from '../pref';
import type { ListCursor } from '../list-cursor';
import { cursorTime, microsOf } from './list-page';

// Модуль hdk, слой core: список статей базы знаний /agent/kb внутри withActor (веха K1, задача 9; ТЗ 18.9 "Список
// статей"; решение 18 плана K1). Какие статьи видны, решают политики hdk_articles (уровень 1 в пространстве статьи):
// запрос фильтров видимости не добавляет.

export const KB_LIST_STATES = ['draft', 'in_review', 'approved', 'scheduled', 'published', 'changes', 'archived'] as const;

export type KbListFilters = {
  state?: (typeof KB_LIST_STATES)[number];
  spaceId?: string;
  /** Раздел и все вложенные в него разделы. */
  sectionId?: string;
  type?: ArticleType;
  /** Есть версия на этом языке. */
  locale?: Locale;
  ownerId?: string;
  /** Номер статьи или слова из одного заголовка любой версии. */
  q?: string;
  original?: boolean;
  /** Веха K2: "Требуют проверки" (пометка актуальности у действующей статьи). */
  needsVerification?: boolean;
  /** План HDK3, часть А: отборы прежнего списка решений. */
  tagId?: string;
  moduleId?: string;
};

/** Курсор списка (план HDK2, У15): время изменения в микросекундах и номер последней строки страницы. */
export type KbListCursor = { micros: string; number: number };

export type KbListRow = FlowListColumns & {
  /** Ключ строки для курсора следующей страницы. */
  cursor: KbListCursor;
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

/**
 * Страница списка: не больше limit строк после курсора after в порядке "новые изменения первыми, затем больший номер".
 * Время изменения считается из трёх строк, поэтому сравнение с курсором идёт поверх выборки (план HDK2, У15).
 */
export async function kbListTx(tx: Tx, filters: KbListFilters, page: { after?: KbListCursor; limit?: number } = {}): Promise<KbListRow[]> {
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
  if (filters.tagId) where.push(sql`exists (select 1 from hdk_article_tags at where at.article_id = a.article_id and at.tag_id = ${filters.tagId}::uuid)`);
  if (filters.moduleId) where.push(sql`a.module_id = ${filters.moduleId}::uuid`);
  if (filters.q) {
    const words = [...new Set(filters.q.split(/\s+/))];
    const title = sql`exists (select 1 from hdk_article_versions v where v.article_id = a.article_id and
      ${sql.join(words.map((word) => searchText(sql`v.title`, word, filters.original ? 'literal' : 'text')), sql` and `)})`;
    const ref = /^(#|№)?\s*(\d{1,12})$/.exec(filters.q);
    if (!ref) where.push(title);
    else {
      const exact = sql`a.number = ${ref[2]}::bigint`;
      where.push(ref[1] ? exact : sql`(${exact} or ${title})`);
    }
  }
  // Состояние в фильтре и на экране берётся из одной колонки до разбиения на страницы.
  const conditions = [sql`true`];
  if (filters.state === 'archived') conditions.push(sql`x.status = 'archived'`);
  else if (filters.state) conditions.push(filters.state === 'changes'
    ? sql`x.status = 'active' and x.flow_state = 'published' and x.has_draft`
    : sql`x.status = 'active' and x.flow_state = ${filters.state}`);
  if (page.after) conditions.push(sql`((extract(epoch from x.updated_on) * 1000000)::bigint, x.number) < (${page.after.micros}::bigint, ${page.after.number}::bigint)`);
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
    micros: string;
  } & FlowListSqlRow>(sql`
    select x.*, (extract(epoch from x.updated_on) * 1000000)::bigint::text as micros from (
    select a.article_id, a.number, coalesce(nullif(w.title, ''), nullif(d.title, ''), p.title, '') as title, a.type, a.status, a.space_id, a.section_id,
           a.original_locale, a.owner_id, a.helped_count, a.not_helped_count,
           greatest(a.modified_on, w.modified_on, d.modified_on, p.modified_on) as updated_on,
           (select jsonb_agg(jsonb_build_object('locale', t.locale, 'published', t.published_version_id is not null,
                                                'draft', t.draft_version_id is not null, 'status', t.status))
              from hdk_article_translations t where t.article_id = a.article_id) as languages,
           d.version_id is not null as has_draft, coalesce(w.state, p.state, 'draft') as flow_state,
           ${verifiedUntilSql} as verified_until, ${verifiedExpiredSql} as verified_expired, ${verificationReasonSql} as verification_reason
      from hdk_articles a
      left join lateral (
        select v.title, v.modified_on, v.state from hdk_article_versions v
        where v.article_id = a.article_id and v.locale = a.original_locale and v.state in ('scheduled', 'approved', 'in_review')
        order by case v.state when 'scheduled' then 1 when 'approved' then 2 else 3 end, v.number desc limit 1
      ) w on true
      left join hdk_article_versions d on d.article_id = a.article_id and d.locale = a.original_locale and d.state = 'draft'
      left join hdk_article_versions p on p.article_id = a.article_id and p.locale = a.original_locale and p.state = 'published'
     where ${sql.join(where, sql` and `)}
    ) x
     where ${sql.join(conditions, sql` and `)}
     order by x.updated_on desc, x.number desc
     limit ${page.limit ?? KB_LIST_LIMIT}`);
  return result.rows.map((row) => ({
    cursor: { micros: row.micros, number: Number(row.number) },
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

// --- Списки работы переводчика (веха K5, поток А, задача 3; KB-22; решения 4 и 5 плана K5) ---

/**
 * Строка списка: статья с опубликованным оригиналом и язык, где нужна работа. missing: опубликованного перевода на
 * язык нет; outdated: опубликованный перевод отстал от оригинала; machine: опубликован машинный перевод без вычитки.
 * changedBlocks: у устаревшего перевода число блоков оригинала, изменившихся с версии, с которой он сделан.
 */
export type TranslationWorkRow = {
  number: number;
  title: string;
  spaceCode: string;
  locale: Locale;
  kind: TranslationListKind;
  originalVersion: number;
  changedBlocks: number | null;
};

export type TranslationWorkFilters = {
  kinds: readonly TranslationListKind[];
  q?: string;
  locale?: Locale;
  spaceId?: string;
  /** "Мои задачи": статьи владельца, где у него уровень автора (переводит сам). */
  ownerId?: string;
  /** Строки после курсора: номер статьи и язык (план HDK3, Ж3). */
  after?: ListCursor;
  limit: number;
};

/** Языки статей видимых пространств (политики hdk_articles), где нужен перевод. Действующие статьи, свежие сверху. */
export async function translationWorkTx(tx: Tx, filters: TranslationWorkFilters): Promise<(TranslationWorkRow & { micros: string })[]> {
  const where = [sql`a.status = 'active'`, sql`l.locale <> a.original_locale`];
  if (filters.q) where.push(taskMatch({ q: filters.q }, sql`ov.title`, sql`l.locale`));
  if (filters.locale) where.push(sql`l.locale = ${filters.locale}`);
  if (filters.spaceId) where.push(sql`a.space_id = ${filters.spaceId}::uuid`);
  if (filters.ownerId) where.push(sql`a.owner_id = ${filters.ownerId}::uuid and app.kb_level(a.space_id) >= ${KB_LEVELS.author}`);
  if (filters.after) {
    const [number, locale] = filters.after.key.split('.');
    const time = cursorTime(filters.after);
    where.push(sql`(ov.modified_on < ${time} or (ov.modified_on = ${time} and (a.number < ${number}::bigint or (a.number = ${number}::bigint and l.locale > ${locale}))))`);
  }
  const kinds = filters.kinds.map((kind) =>
    kind === 'missing'
      ? sql`t.published_version_id is null`
      : sql`(t.published_version_id is not null and t.status = ${kind})`,
  );
  where.push(sql`(${sql.join(kinds, sql` or `)})`);
  const result = await tx.execute<{ number: string; title: string; space_code: string; locale: Locale; kind: TranslationListKind; original_version: number; changed_blocks: number | null; micros: string }>(sql`
    select ${microsOf(sql`ov.modified_on`)} as micros, a.number, ov.title, s.code as space_code, l.locale, ov.number as original_version,
           case when t.published_version_id is null then 'missing' else t.status end as kind,
           case when t.published_version_id is not null and t.status = 'outdated' and sv.doc is not null then
             (select count(*)::int from jsonb_array_elements(ov.doc->'blocks') ob
               where not exists (select 1 from jsonb_array_elements(sv.doc->'blocks') sb where sb = ob))
           end as changed_blocks
      from hdk_articles a
      join hdk_spaces s on s.space_id = a.space_id
      join hdk_article_translations ot on ot.article_id = a.article_id and ot.locale = a.original_locale and ot.published_version_id is not null
      join hdk_article_versions ov on ov.version_id = ot.published_version_id
      cross join jsonb_array_elements_text(${JSON.stringify(LOCALES)}::jsonb) as l(locale)
      left join hdk_article_translations t on t.article_id = a.article_id and t.locale = l.locale
      left join hdk_article_versions tv on tv.version_id = t.published_version_id
      left join hdk_article_versions sv on sv.version_id = tv.source_version_id
     where ${sql.join(where, sql` and `)}
     order by ov.modified_on desc, a.number desc, l.locale
     limit ${filters.limit}`);
  return result.rows.map((row) => ({
    micros: row.micros,
    number: Number(row.number),
    title: row.title,
    spaceCode: row.space_code,
    locale: row.locale,
    kind: row.kind,
    originalVersion: Number(row.original_version),
    changedBlocks: row.changed_blocks === null ? null : Number(row.changed_blocks),
  }));
}
