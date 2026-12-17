import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { SEARCH_LIST_LIMIT, SEMANTIC_CANDIDATES, SEMANTIC_MAX_DISTANCE, TRIGRAM_MIN_SIMILARITY } from '../pref';
import type { ArticleType, KbAudience, SearchKind } from '../pref';

// Модуль hdk, слой core: гибридный поиск решений (ТЗ 11.6, FR-SOL-08; план M5, задача 10, решение 17). Три списка:
// полнотекстовый (слова запроса по конфигурации языка документа, любое из слов), триграммы по заголовку и смысловой
// (косинусное расстояние вектора запроса меньше порога). Каждый список даёт не больше 20 мест, документ получает очки
// 1/(60 + место) за каждый список (RRF). Запрос идёт в транзакции актора: клиенту политика RLS отдаёт только строки
// с аудиторией clients, копию для читателей тоже. Отбор по уверенности, прибавка за модуль и не больше трёх решений
// делает слой api (rankHits). Обращения в этом запросе не участвуют вовсе: время ответа от них не зависит.

export type SearchHit = {
  articleId: string;
  locale: Locale;
  moduleId: string | null;
  audience: KbAudience;
  number: number;
  slug: string;
  title: string;
  /** Сумма 1/(60 + место) по спискам. */
  rrf: number;
  /** В скольких списках из трёх нашёлся документ. */
  lists: number;
  /** Все слова запроса есть в документе (их не меньше двух). */
  allWords: boolean;
  /** Косинусное расстояние до вектора запроса, если документ попал в смысловой список. */
  distance: number | null;
  /** Вид статьи строки индекса (веха K4): по нему выдача скрывает виды из UNLISTED_TYPES. */
  type: ArticleType;
  /** Лучшая часть статьи на этом языке (веха K4, решение 3): номер, заголовок раздела и блоки копии. */
  part: number;
  heading: string | null;
  blockIds: string[];
};

export type SearchQuery = {
  text: string;
  /** Вектор запроса; null: сервис векторов недоступен, смыслового списка нет (решение 5). */
  vector: readonly number[] | null;
  locales: readonly Locale[];
  audiences: readonly KbAudience[];
  /**
   * Список слов из Typesense (план W6, решение 6): документы <решение, язык, часть> по месту, признак "все слова".
   * Есть: он заменяет полнотекстовый и триграммный списки, смысловой остаётся в pgvector. Нет: прежние списки SQL.
   * part не задан (идеи, документы до вехи K4): часть 0.
   */
  words?: readonly { refId: string; locale: Locale; allWords: boolean; part?: number }[];
  /**
   * Отдельные справки (EXT1-4d, решение 0347): only: только строки этих пространств (поиск справки партнёров, чат сайта
   * с выбранной справкой); except: без строк этих пространств (общая открытая справка). Не задано: как раньше.
   */
  spaces?: { only?: readonly string[]; except?: readonly string[] };
};

/** Условие пространств для строки индекса alias (EXT1-4d). */
function spaceFilter(alias: 'd' | 'v', spaces: SearchQuery['spaces']) {
  const column = alias === 'd' ? sql`d.space_id` : sql`v.space_id`;
  const only = spaces?.only ? sql` and ${column} = any(${sql.param([...spaces.only])}::uuid[])` : sql``;
  const except = spaces?.except && spaces.except.length > 0 ? sql` and (${column} is null or not (${column} = any(${sql.param([...spaces.except])}::uuid[])))` : sql``;
  return sql`${only}${except}`;
}

/**
 * Общая часть гибридного запроса 11.6 для одного вида документов индекса: CTE q, docs, fts, trg, vec, hits. Решения и
 * похожие идеи (план M7, решение 23) ищутся одним и тем же запросом; различается только итоговая выборка.
 *
 * Веха K4, решение 3: строк индекса у статьи несколько (части). Каждый список ранжирует части, но место в списке
 * получает статья на языке: из её частей в список идёт лучшая. Очки, число списков и признаки уверенности считаются
 * по статье, как на этапе 1, поэтому короткая статья с одной частью получает те же очки, что раньше. Триграммы
 * сравнивают запрос с заголовком статьи и читают только части 0.
 */
function hybridCte(query: SearchQuery, kind: SearchKind) {
  const vector = query.vector ? `[${query.vector.join(',')}]` : null;
  // Триграммы: более короткая из двух строк (запрос или заголовок) ищется как часть более длинной (word_similarity).
  // Конфигурации языков записаны прямо: так же, как app.hdk_text_config у триггера миграции 0074.
  return sql`
    with q as (
      select
        nullif(replace(plainto_tsquery('pg_catalog.russian', ${query.text})::text, ' & ', ' | '), '')::tsquery as ru_any,
        nullif(replace(plainto_tsquery('pg_catalog.english', ${query.text})::text, ' & ', ' | '), '')::tsquery as en_any,
        nullif(replace(plainto_tsquery('pg_catalog.simple', app.hdk_search_text('uz', ${query.text}))::text, ' & ', ' | '), '')::tsquery as uz_any,
        plainto_tsquery('pg_catalog.russian', ${query.text}) as ru_all,
        plainto_tsquery('pg_catalog.english', ${query.text}) as en_all,
        plainto_tsquery('pg_catalog.simple', app.hdk_search_text('uz', ${query.text})) as uz_all,
        app.hdk_search_text('uz', ${query.text}) as uz_text
    ),
    -- Векторы в docs не берутся: docs читается четырежды и копируется во временный файл, а вектор нужен только
    -- смысловому списку, он читает те же строки индекса с теми же условиями сам (замер подготовки M9, задача 4).
    docs as (
      select d.search_document_id as id, d.ref_id, d.locale, d.part, d.module_id, d.audience, d.published_id, d.title, d.tsv,
             case d.locale when 'ru' then q.ru_any when 'en' then q.en_any else q.uz_any end as any_words,
             case d.locale when 'ru' then q.ru_all when 'en' then q.en_all else q.uz_all end as all_words
        from hdk_search_documents d, q
       where d.kind = ${kind} and d.audience = any(${sql.param(query.audiences)}::text[]) and d.locale = any(${sql.param(query.locales)}::text[])${spaceFilter('d', query.spaces)}
    ),
    ${query.words ? wordsLists(query.words) : sqlLists(query.text)},
    vec as (
      select id, ref_id, locale, part, row_number() over (order by dist, id) as r, dist
        from (select distinct on (s.ref_id, s.locale) s.id, s.ref_id, s.locale, s.part, s.dist
                from (select v.search_document_id as id, v.ref_id, v.locale, v.part, v.embedding <=> ${vector}::vector as dist
                        from hdk_search_documents v
                       where v.kind = ${kind} and v.audience = any(${sql.param(query.audiences)}::text[]) and v.locale = any(${sql.param(query.locales)}::text[])${spaceFilter('v', query.spaces)}
                         and ${vector}::text is not null and v.embedding is not null
                       -- План HDK2, М3: ближайшие строки по индексу HNSW (hdk_search_documents_i5), затем лучшая часть
                       -- статьи. Прежний запрос считал расстояние до каждой строки нужных языков и аудиторий.
                       order by v.embedding <=> ${vector}::vector
                       limit ${SEMANTIC_CANDIDATES}) s
               where s.dist < ${SEMANTIC_MAX_DISTANCE}
               order by s.ref_id, s.locale, s.dist, s.part) best
       order by r
       limit ${SEARCH_LIST_LIMIT}
    ),
    hits as (select ref_id, locale from fts union select ref_id, locale from trg union select ref_id, locale from vec)`;
}

/** Полнотекстовый и триграммный списки SQL (ТЗ 11.6): путь без Typesense. */
function sqlLists(text: string) {
  // Узбекские заголовки сравниваются с запросом после app.hdk_search_text (план IMP1, решение 3): кириллица, старая и
  // новая латиница сводятся в одно. Индекс триграмм по заголовку этот список и раньше не читал: word_similarity
  // считается для каждой части 0 из docs, отобранных по виду, аудитории и языку. Сведение заголовка добавляет
  // вызов функции только на строках узбекского языка, план запроса не меняется.
  return sql`fts as (
      select id, ref_id, locale, part, row_number() over (order by rank desc, id) as r, every_word
        from (select distinct on (ref_id, locale) id, ref_id, locale, part, ts_rank(tsv, any_words) as rank,
                     numnode(all_words) >= 3 and tsv @@ all_words as every_word
                from docs
               where any_words is not null and tsv @@ any_words
               order by ref_id, locale, (numnode(all_words) >= 3 and tsv @@ all_words) desc, ts_rank(tsv, any_words) desc, part) best
       order by r
       limit ${SEARCH_LIST_LIMIT}
    ),
    trg as (
      select id, ref_id, locale, row_number() over (order by sim desc, id) as r
        from (select id, ref_id, locale,
                     case when char_length(t) >= char_length(qt) then word_similarity(qt, t) else word_similarity(t, qt) end as sim
                from (select d.id, d.ref_id, d.locale,
                             case when d.locale = 'uz' then app.hdk_search_text('uz', d.title) else d.title end as t,
                             case when d.locale = 'uz' then q.uz_text else ${text}::text end as qt
                        from docs d, q
                       where d.part = 0) u) s
       where sim >= ${TRIGRAM_MIN_SIMILARITY}
       order by r
       limit ${SEARCH_LIST_LIMIT}
    )`;
}

/**
 * Список слов из Typesense вместо fts и trg (план W6, решение 6): место документа в списке Typesense, строки индекса
 * берутся из docs, то есть под тем же отбором аудитории и языка и под RLS актора. Триграммный список пуст: опечатки и
 * начало слова уже учёл Typesense. Части, которой в индексе базы уже нет, в списке не будет.
 */
function wordsLists(words: NonNullable<SearchQuery['words']>) {
  const top = words.slice(0, SEARCH_LIST_LIMIT);
  return sql`ts as (
      select * from unnest(${sql.param(top.map((w) => w.refId))}::uuid[], ${sql.param(top.map((w) => w.locale))}::text[], ${sql.param(top.map((w) => w.part ?? 0))}::int[], ${sql.param(top.map((w) => w.allWords))}::boolean[])
        with ordinality as t(ref_id, locale, part, every_word, r)
    ),
    fts as (
      select distinct on (d.ref_id, d.locale) d.id, d.ref_id, d.locale, d.part, ts.r, ts.every_word
        from ts join docs d on d.ref_id = ts.ref_id and d.locale = ts.locale and d.part = ts.part
       order by d.ref_id, d.locale, ts.r
    ),
    trg as (select null::uuid as id, null::uuid as ref_id, null::text as locale, null::bigint as r where false)`;
}

/** Очки и признаки уверенности документа по трём спискам (RRF). */
const scoreColumns = sql`
           (coalesce(1.0 / (60 + fts.r), 0) + coalesce(1.0 / (60 + trg.r), 0) + coalesce(1.0 / (60 + vec.r), 0))::float8 as rrf,
           ((fts.id is not null)::int + (trg.id is not null)::int + (vec.id is not null)::int) as lists,
           coalesce(fts.every_word, false) as all_words,
           vec.dist::float8 as distance`;

/**
 * Строки выдачи: только статьи хотя бы одного из трёх списков (hits, до 60 строк), а не все документы с проверкой
 * "есть ли в списке". Иначе планировщик соединяет каждый документ вида с каждым списком вложенным циклом: на 3000
 * строк индекса это 40 из 110 мс запроса (замер подготовки M9, задача 4).
 */
const scoreJoins = sql`
      left join fts on fts.ref_id = h.ref_id and fts.locale = h.locale
      left join trg on trg.ref_id = h.ref_id and trg.locale = h.locale
      left join vec on vec.ref_id = h.ref_id and vec.locale = h.locale`;

/**
 * Лучшая часть статьи (решение 3 плана K4): часть из списка слов или смыслового, у которой место в своём списке выше;
 * при равенстве часть списка слов. Совпал только заголовок: часть 0.
 */
const bestPart = sql`case when fts.id is not null and (vec.id is null or fts.r <= vec.r) then fts.id when vec.id is not null then vec.id else d.id end`;

/**
 * План HDK2, М3: индекс HNSW с условиями (вид, аудитория, язык, пространство) продолжает обход, пока не наберёт
 * SEMANTIC_CANDIDATES подходящих строк (pgvector 0.8, iterative_scan). Без этого он отдал бы ef_search ближайших и
 * отбросил чужие, список стал бы короче. Порядок relaxed_order: внешний запрос сам сортирует по расстоянию.
 */
async function semanticScanTx(tx: Tx, query: Pick<SearchQuery, 'vector'>): Promise<void> {
  if (query.vector) await tx.execute(sql`select set_config('hnsw.iterative_scan', 'relaxed_order', true)`);
}

export async function hybridSearchTx(tx: Tx, query: SearchQuery): Promise<SearchHit[]> {
  await semanticScanTx(tx, query);
  const result = await tx.execute<{
    article_id: string;
    locale: Locale;
    module_id: string | null;
    audience: KbAudience;
    article_number: string;
    slug: string;
    title: string;
    rrf: number;
    lists: number;
    all_words: boolean;
    distance: number | null;
    article_type: ArticleType;
    part: number;
    heading: string | null;
    block_ids: string[];
  }>(sql`${hybridCte(query, 'article')}
    select d.ref_id as article_id, d.locale, d.module_id, d.audience, p.article_number, p.slug, p.title, p.type as article_type,
           b.part, b.heading, b.block_ids, ${scoreColumns}
      from hits h
      join docs d on d.ref_id = h.ref_id and d.locale = h.locale and d.part = 0
      join hdk_published p on p.published_id = d.published_id
      ${scoreJoins}
      join hdk_search_documents b on b.search_document_id = ${bestPart}`);
  return result.rows.map((row) => ({
    articleId: row.article_id,
    locale: row.locale,
    moduleId: row.module_id,
    audience: row.audience,
    number: Number(row.article_number),
    slug: row.slug,
    title: row.title,
    rrf: Number(row.rrf),
    lists: Number(row.lists),
    allWords: row.all_words,
    distance: row.distance === null ? null : Number(row.distance),
    type: row.article_type,
    part: Number(row.part),
    heading: row.heading,
    blockIds: row.block_ids ?? [],
  }));
}

/** Документ идеи в выдаче гибридного поиска: идентификатор идеи, язык строки и очки. Текст и счётчики даёт модуль hdi. */
export type IdeaSearchHit = { ideaId: string; locale: Locale; rrf: number; lists: number; allWords: boolean; distance: number | null };

/** Похожие идеи (план M7, решение 23): тот же запрос 11.6 по строкам вида idea, только аудитория clients. */
export async function hybridIdeaSearchTx(tx: Tx, query: Omit<SearchQuery, 'audiences'>): Promise<IdeaSearchHit[]> {
  await semanticScanTx(tx, query);
  const result = await tx.execute<{ ref_id: string; locale: Locale; rrf: number; lists: number; all_words: boolean; distance: number | null }>(sql`${hybridCte(
    { ...query, audiences: ['clients'] },
    'idea',
  )}
    select h.ref_id, h.locale, ${scoreColumns}
      from hits h
      ${scoreJoins}`);
  return result.rows.map((row) => ({
    ideaId: row.ref_id,
    locale: row.locale,
    rrf: Number(row.rrf),
    lists: Number(row.lists),
    allWords: row.all_words,
    distance: row.distance === null ? null : Number(row.distance),
  }));
}

/** Опубликованная копия решения на одном из языков: для точного совпадения сигнатуры (решение 17). */
export async function publishedForArticleTx(tx: Tx, articleId: string, locales: readonly Locale[], audiences: readonly KbAudience[]) {
  const result = await tx.execute<{ locale: Locale; module_id: string | null; audience: KbAudience; article_number: string; slug: string; title: string; type: ArticleType }>(sql`
    select p.locale, p.module_ids[1] as module_id, p.audience, p.article_number, p.slug, p.title, p.type
      from hdk_published p
     where p.article_id = ${articleId}::uuid and p.audience = any(${sql.param(audiences)}::text[]) and p.locale = any(${sql.param(locales)}::text[])
     order by array_position(${sql.param(locales)}::text[], p.locale)
     limit 1`);
  const row = result.rows[0];
  return row ? { articleId, locale: row.locale, moduleId: row.module_id, audience: row.audience, number: Number(row.article_number), slug: row.slug, title: row.title, type: row.type } : null;
}
