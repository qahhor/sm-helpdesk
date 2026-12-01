import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { articleByNumberTx } from '../core/editor';
import { levelTx } from '../core/spaces';
import { addArticleTagsTx, articleTagIdsTx, deleteTagTx, hasLevelAnywhereTx, insertTagTx, removeArticleTagsTx, renameTagTx, syncPublishedTagsTx, type TagRow, tagsTx, visibleTagNameTakenTx } from '../core/tags';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, ARTICLE_TAGS_MAX, KB_LEVELS, TAG_NAME_MAX } from '../pref';
import type { TagName } from '../schema';

// Модуль hdk, слой api: теги статей (веха K0, задача 4; KB-16; решение 0192). Точки входа только для сотрудника;
// клиент и посетитель получают теги только через tag_ids копии опубликованного (политика hdk_tags_reader_select).
// Права по уровню в пространстве проверяет и код (ответ "нет прав"), и база (политики миграции 0146): создать тег
// может автор (уровень 2 хотя бы в одном пространстве), переименовать и удалить управляющий (уровень 5 хотя бы в
// одном), поставить и снять тег статье автор статьи (уровень 2 в её пространстве). Читатели видят изменение тегов
// опубликованной статьи сразу, если его сделал публикующий (уровень 4), иначе со следующей публикацией. Каждое
// изменение пишет журнал аудита той же транзакцией.

export type { TagRow } from '../core/tags';
export type { TagName } from '../schema';

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

/** Код ошибки PostgreSQL: withActor бросает ошибку драйвера с полем code. */
const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

/**
 * Повтор ключа: конфликт; нарушение ограничения или ключа: неверный ввод; отказ политики: нет прав. hiddenName: повтор
 * названия тега, который дошёл до индекса базы, значит, что название занято тегом, которого сотрудник не видит (тег
 * статей закрытого пространства): видимый повтор saveTag находит сам и отвечает конфликтом. Причина не называется,
 * ответ тот же, что на любой отклонённый ввод (волна W15, строка A1.3; долг K0 B4; решение 0224).
 */
function mapDbError(error: unknown, opts: { hiddenName?: boolean } = {}): never {
  if (error instanceof HdkError) throw error;
  const pg = pgCode(error);
  if (pg === '23505') throw new HdkError(opts.hiddenName ? 'invalid_input' : 'conflict');
  if (pg === '23514' || pg === '23503' || pg === '22P02') throw new HdkError('invalid_input');
  if (pg === '42501') throw new HdkError('forbidden');
  throw error;
}

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

const name = z.string().trim().min(1).max(TAG_NAME_MAX);
const tagName = z.strictObject({ ru: name, uz: name.optional(), en: name.optional() });
const saveInput = z.strictObject({ tagId: z.uuid().optional(), name: tagName });
const tagInput = z.strictObject({ tagId: z.uuid() });
const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);
const articleInput = z.strictObject({ number });
const setInput = z.strictObject({
  number,
  tagIds: z
    .array(z.uuid())
    .max(ARTICLE_TAGS_MAX)
    .refine((ids) => new Set(ids).size === ids.length),
});

/** Название без пустых языков: в базе только заданные ключи. */
const clean = (value: z.infer<typeof tagName>): TagName => ({ ru: value.ru, ...(value.uz ? { uz: value.uz } : {}), ...(value.en ? { en: value.en } : {}) });

/** Теги, видимые сотруднику, по русскому названию, с числом видимых ему статей (выбор в редакторе, фильтр списка). */
export async function listTags(ctx: StaffContext): Promise<TagRow[]> {
  requireStaff(ctx);
  return withActor(ctx.actor, (tx) => tagsTx(tx));
}

/**
 * Новый тег (автор) или новое название тега (управляющий). Повтор русского названия видимого тега без учёта регистра:
 * конфликт; название занято невидимым тегом: неверный ввод без причины.
 */
export async function saveTag(ctx: StaffContext, input: unknown): Promise<{ tagId: string; created: boolean }> {
  requireStaff(ctx);
  const data = parse(saveInput, input);
  const value = clean(data.name);
  try {
    return await withActor(ctx.actor, async (tx) => {
      if (!data.tagId) {
        if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.author))) throw new HdkError('forbidden');
        if (await visibleTagNameTakenTx(tx, value.ru)) throw new HdkError('conflict');
        const tagId = await insertTagTx(tx, value);
        await writeAudit(tx, { action: 'kb.tag_saved', objectType: 'kb_tag', objectId: tagId, diff: { name: value, created: true } });
        return { tagId, created: true };
      }
      const [tag] = await tagsTx(tx, [data.tagId]);
      if (!tag) throw new HdkError('not_found');
      if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.manager))) throw new HdkError('forbidden');
      if (await visibleTagNameTakenTx(tx, value.ru, tag.tagId)) throw new HdkError('conflict');
      if (!(await renameTagTx(tx, tag.tagId, value))) throw new HdkError('forbidden');
      await writeAudit(tx, { action: 'kb.tag_saved', objectType: 'kb_tag', objectId: tag.tagId, diff: { name: value, from: tag.name, created: false } });
      return { tagId: tag.tagId, created: false };
    });
  } catch (error) {
    mapDbError(error, { hiddenName: true });
  }
}

/** Удаление тега (управляющий): тег снимается со всех статей и из копий для читателей перестаёт быть виден. */
export async function deleteTag(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(tagInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const [tag] = await tagsTx(tx, [data.tagId]);
      if (!tag) throw new HdkError('not_found');
      if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.manager))) throw new HdkError('forbidden');
      if (!(await deleteTagTx(tx, tag.tagId))) throw new HdkError('forbidden');
      await writeAudit(tx, { action: 'kb.tag_deleted', objectType: 'kb_tag', objectId: tag.tagId, diff: { name: tag.name, articles: tag.articles } });
    });
  } catch (error) {
    mapDbError(error);
  }
}

/** Теги статьи по номеру; статья не видна сотруднику: не найдено. */
export async function articleTags(ctx: StaffContext, input: unknown): Promise<string[]> {
  requireStaff(ctx);
  const data = parse(articleInput, input);
  return withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) throw new HdkError('not_found');
    return articleTagIdsTx(tx, article.articleId);
  });
}

/**
 * Теги статьи целиком (до 20): что добавить и что снять, считает функция. Неизвестный или невидимый тег: неверный
 * ввод. Публикующий (уровень 4 в пространстве статьи) меняет и теги копий для читателей, автор только теги статьи.
 */
export async function setArticleTags(ctx: StaffContext, input: unknown): Promise<{ tagIds: string[] }> {
  requireStaff(ctx);
  const data = parse(setInput, input);
  try {
    return await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, data.number);
      if (!article) throw new HdkError('not_found');
      const level = await levelTx(tx, article.spaceId);
      if (level < KB_LEVELS.author) throw new HdkError('forbidden');
      if ((await tagsTx(tx, data.tagIds)).length !== data.tagIds.length) throw new HdkError('invalid_input');
      const current = await articleTagIdsTx(tx, article.articleId);
      const added = data.tagIds.filter((id) => !current.includes(id)).sort();
      const removed = current.filter((id) => !data.tagIds.includes(id)).sort();
      if (added.length === 0 && removed.length === 0) return { tagIds: current };
      await removeArticleTagsTx(tx, article.articleId, removed);
      await addArticleTagsTx(tx, article.articleId, added);
      const published = level >= KB_LEVELS.publisher && (await syncPublishedTagsTx(tx, article.articleId)) > 0;
      await writeAudit(tx, { action: 'kb.article_tagged', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, added, removed, published } });
      return { tagIds: await articleTagIdsTx(tx, article.articleId) };
    });
  } catch (error) {
    mapDbError(error);
  }
}
