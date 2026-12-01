import 'server-only';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { kbArticleTags, kbTags, type TagName } from '../schema';

// Модуль hdk, слой core: теги статей внутри withActor (веха K0, задача 4; KB-16; решение 0192). Что актору видно и что
// он может менять, решают политики миграции 0146; слой api проверяет уровень ещё раз до записи, чтобы ответить "нет
// прав", а не "не найдено".

export type TagRow = {
  tagId: string;
  name: TagName;
  /** Сколько видимых актору статей с этим тегом. */
  articles: number;
};

/** Видимые актору теги по русскому названию, с числом видимых ему статей. */
export async function tagsTx(tx: Tx, ids?: readonly string[]): Promise<TagRow[]> {
  if (ids && ids.length === 0) return [];
  const filter = ids ? sql`where t.tag_id in (${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})` : sql``;
  const result = await tx.execute<{ tag_id: string; name: TagName; articles: string }>(sql`
    select t.tag_id, t.name, (select count(*) from hdk_article_tags x where x.tag_id = t.tag_id) as articles
      from hdk_tags t ${filter}
     order by lower(t.name ->> 'ru'), t.tag_id`);
  return result.rows.map((row) => ({ tagId: row.tag_id, name: row.name, articles: Number(row.articles) }));
}

/** Уровень актора не ниже min хотя бы в одном пространстве (политики тегов: создание 2, правка и удаление 5). */
export async function hasLevelAnywhereTx(tx: Tx, min: number): Promise<boolean> {
  const result = await tx.execute<{ ok: boolean }>(sql`select cardinality(app.kb_spaces(${min}::integer)) > 0 as ok`);
  return result.rows[0]?.ok === true;
}

export async function insertTagTx(tx: Tx, name: TagName): Promise<string> {
  const [row] = await tx.insert(kbTags).values({ name }).returning({ tagId: kbTags.tagId });
  return row!.tagId;
}

/**
 * Занято ли русское название тегом, который актор видит (без учёта регистра, как индекс hdk_tags_u1). Тег статей
 * закрытого пространства политика не отдаёт: про него вызывающий не узнаёт (волна W15, строка A1.3).
 */
export async function visibleTagNameTakenTx(tx: Tx, ru: string, exceptTagId?: string): Promise<boolean> {
  const rows = await tx.execute<{ tag_id: string }>(sql`select tag_id from hdk_tags where lower(name ->> 'ru') = lower(${ru}) limit 1`);
  const found = rows.rows[0]?.tag_id;
  return found !== undefined && found !== exceptTagId;
}

export async function renameTagTx(tx: Tx, tagId: string, name: TagName): Promise<boolean> {
  const rows = await tx.update(kbTags).set({ name }).where(eq(kbTags.tagId, tagId)).returning({ tagId: kbTags.tagId });
  return rows.length > 0;
}

export async function deleteTagTx(tx: Tx, tagId: string): Promise<boolean> {
  const rows = await tx.delete(kbTags).where(eq(kbTags.tagId, tagId)).returning({ tagId: kbTags.tagId });
  return rows.length > 0;
}

/** Теги статьи, по идентификатору. */
export async function articleTagIdsTx(tx: Tx, articleId: string): Promise<string[]> {
  const rows = await tx.select({ tagId: kbArticleTags.tagId }).from(kbArticleTags).where(eq(kbArticleTags.articleId, articleId));
  return rows.map((row) => row.tagId).sort();
}

export async function addArticleTagsTx(tx: Tx, articleId: string, tagIds: readonly string[]): Promise<void> {
  if (tagIds.length === 0) return;
  await tx
    .insert(kbArticleTags)
    .values(tagIds.map((tagId) => ({ articleId, tagId })))
    .onConflictDoNothing();
}

export async function removeArticleTagsTx(tx: Tx, articleId: string, tagIds: readonly string[]): Promise<void> {
  if (tagIds.length === 0) return;
  await tx.delete(kbArticleTags).where(and(eq(kbArticleTags.articleId, articleId), inArray(kbArticleTags.tagId, [...tagIds])));
}

/**
 * Теги статьи в копии для читателей на всех языках (решение 0192): публикация и правка тегов публикующим. Копию
 * меняет только уровень 4 и система (политика hdk_published_publisher_update). Возвращает число изменённых копий.
 */
export async function syncPublishedTagsTx(tx: Tx, articleId: string): Promise<number> {
  // Только копии, где теги другие: без тегов публикация не трогает копии лишний раз (очередь индекса, отметки строки).
  const result = await tx.execute(sql`
    with tags as (select coalesce(array_agg(x.tag_id order by x.tag_id), '{}') as ids from hdk_article_tags x where x.article_id = ${articleId}::uuid)
    update hdk_published p set tag_ids = tags.ids from tags
     where p.article_id = ${articleId}::uuid and p.tag_ids is distinct from tags.ids`);
  return result.rowCount ?? 0;
}
