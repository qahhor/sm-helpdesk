import 'server-only';
import { asc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { HdrError, isUniqueViolation } from '../error';
import { TAG_DEFAULT_COLOR, type TagColor } from '../pref';
import { tags } from '../schema';

// Модуль hdr, слой core: справочник тегов обращений (FR-AUTO-13; план M8, задача 1, решение 8). Читают сотрудники,
// создаёт тот, кто ведёт обращения (на лету при постановке тега), меняет и удаляет администратор: права держит
// политика RLS, код проверяет роль раньше, чтобы ответить кодом. Связь тега с обращением ведёт модуль hdt.

export type Tag = { tagId: string; name: string; color: TagColor };
/** Тег справочника с описанием "когда ставить" (план HDR2, 1.5). */
export type KnownTag = Tag & { description: string | null };

const columns = { tagId: tags.tagId, name: tags.name, color: tags.color };
/** Сравнение названий без учёта регистра делает база: тем же выражением, что уникальный индекс hdr_tags_u1. */
const sameName = (name: string) => sql`lower(${tags.name}) = lower(${name})`;

/** Все теги по названию. */
export async function listTagsTx(actor: StaffActor | SystemActor): Promise<KnownTag[]> {
  return withActor(actor, (tx) => tx.select({ ...columns, description: tags.description }).from(tags).orderBy(asc(sql`lower(${tags.name})`), asc(tags.tagId)));
}

/** Теги, созданные не раньше момента: обзор новых на экране тегов. */
export async function tagsSinceTx(actor: StaffActor, since: Date): Promise<Set<string>> {
  const rows = await withActor(actor, (tx) => tx.select({ tagId: tags.tagId }).from(tags).where(gte(tags.createdOn, since)));
  return new Set(rows.map((row) => row.tagId));
}

/** Теги по идентификаторам в транзакции вызывающего: модуль обращений подписывает ими свои строки. */
export async function tagsByIdTx(tx: Tx, tagIds: readonly string[]): Promise<Map<string, Tag>> {
  if (tagIds.length === 0) return new Map();
  const rows = await tx.select(columns).from(tags).where(inArray(tags.tagId, [...new Set(tagIds)]));
  return new Map(rows.map((row) => [row.tagId, row]));
}

/**
 * Тег по названию без учёта регистра; нет такого: создаётся с цветом по умолчанию и записью журнала. Работает в
 * транзакции действия над обращением: откатилось действие, не осталось и тега. Название уже проверено схемой.
 */
export async function findOrCreateTagTx(tx: Tx, name: string): Promise<Tag & { created: boolean }> {
  // Два сотрудника создают один тег одновременно: второй ждёт на уникальном индексе и получает строку первого.
  const [created] = await tx.insert(tags).values({ name, color: TAG_DEFAULT_COLOR }).onConflictDoNothing().returning(columns);
  if (created) {
    await writeAudit(tx, { action: 'tag.created', objectType: 'tag', objectId: created.tagId, diff: { name } });
    return { ...created, created: true };
  }
  const [found] = await tx.select(columns).from(tags).where(sameName(name)).limit(1);
  if (!found) throw new Error('hdr: тег не создан и не найден');
  return { ...found, created: false };
}

/** Новый тег с цветом от администратора. Название занято (без учёта регистра): tag_taken. */
export async function createTagTx(actor: StaffActor, input: { name: string; color: TagColor; description?: string | null }): Promise<Tag> {
  if (actor.staffRole !== 'admin') throw new HdrError('forbidden');
  return withActor(actor, async (tx) => {
    const [created] = await tx.insert(tags).values(input).onConflictDoNothing().returning(columns);
    if (!created) throw new HdrError('tag_taken');
    await writeAudit(tx, { action: 'tag.created', objectType: 'tag', objectId: created.tagId, diff: { name: input.name, color: input.color, ...(input.description ? { description: input.description } : {}) } });
    return created;
  });
}

/**
 * Переименовать и перекрасить. Название занято другим тегом: tag_taken, в том числе при одновременном переименовании
 * двух тегов в одно название (уникальный индекс hdr_tags_u1; план HDR1, К1). Нет тега: not_found.
 */
export async function updateTagTx(actor: StaffActor, input: { tagId: string; name: string; color: TagColor; description?: string | null }): Promise<void> {
  if (actor.staffRole !== 'admin') throw new HdrError('forbidden');
  await withActor(actor, async (tx) => {
    const [before] = await tx.select({ ...columns, description: tags.description }).from(tags).where(eq(tags.tagId, input.tagId)).limit(1).for('update');
    if (!before) throw new HdrError('not_found');
    const description = input.description === undefined ? before.description : input.description;
    const [taken] = await tx.select({ tagId: tags.tagId }).from(tags).where(sameName(input.name)).limit(1);
    if (taken && taken.tagId !== input.tagId) throw new HdrError('tag_taken');
    if (before.name === input.name && before.color === input.color && before.description === description) return;
    await tx.update(tags).set({ name: input.name, color: input.color, description }).where(eq(tags.tagId, input.tagId));
    await writeAudit(tx, {
      action: 'tag.updated',
      objectType: 'tag',
      objectId: input.tagId,
      diff: { name: { from: before.name, to: input.name }, color: { from: before.color, to: input.color }, ...(before.description === description ? {} : { description: { from: before.description, to: description } }) },
    });
  }).catch((error: unknown) => {
    if (isUniqueViolation(error, 'hdr_tags_u1')) throw new HdrError('tag_taken');
    throw error;
  });
}

export type TagPair = { from: Tag; to: Tag };

/** Оба тега слияния под блокировкой: их не переименуют, не удалят и не поставят на обращение, пока оно идёт. */
export async function lockTagPairTx(tx: Tx, fromId: string, toId: string): Promise<TagPair> {
  const rows = await tx.select(columns).from(tags).where(inArray(tags.tagId, [fromId, toId])).orderBy(asc(tags.tagId)).for('update');
  const [from, to] = [fromId, toId].map((id) => rows.find((row) => row.tagId === id));
  if (!from || !to) throw new HdrError('not_found');
  return { from, to };
}

/** Конец слияния: исходный тег удалён, запись журнала стоит на целевом. */
export async function closeMergedTagTx(tx: Tx, { from, to }: TagPair, tickets: number): Promise<void> {
  await tx.delete(tags).where(eq(tags.tagId, from.tagId));
  await writeAudit(tx, { action: 'tag.merged', objectType: 'tag', objectId: to.tagId, diff: { from: from.name, to: to.name, fromId: from.tagId, tickets } });
}

/** Удалить тег: со всех обращений его снимает внешний ключ hdt_ticket_tags_f2. Нет тега: not_found. */
export async function deleteTagTx(actor: StaffActor, tagId: string): Promise<void> {
  if (actor.staffRole !== 'admin') throw new HdrError('forbidden');
  await withActor(actor, async (tx) => {
    const [deleted] = await tx.delete(tags).where(eq(tags.tagId, tagId)).returning(columns);
    if (!deleted) throw new HdrError('not_found');
    await writeAudit(tx, { action: 'tag.deleted', objectType: 'tag', objectId: tagId, diff: { name: deleted.name } });
  });
}
