import 'server-only';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { articleByNumberTx, type ArticleRow } from '../core/editor';
import { levelTx } from '../core/spaces';
import { deleteNoteTx, insertNoteTx, noteByIdTx, notesTx, updateNoteTx } from '../core/staff-notes';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, KB_LEVELS, STAFF_NOTE_MAX } from '../pref';

// Модуль hdk, слой api: заметки для сотрудников к статье (веха K1, задача 7; KB-38; K-I3; решение 0207). Точки входа
// только для сотрудника: клиенту, посетителю и AI-сотруднику заметок нет ни в одной функции, и база не отдаёт им ни
// одной строки (политик для них нет). Заметку не читает ни один путь в модель: перевод, первая линия и инструменты
// сервера MCP берут текст статьи из версий и копии, а не отсюда.
//
// Права по уровню в пространстве статьи проверяют и код (ответ "нет прав"), и база (политики миграции 0153): читает
// уровень 1, пишет уровень 2, свою заметку автор правит и удаляет, чужую удаляет управляющий (уровень 5), но не
// переписывает. Каждое изменение пишет журнал аудита той же транзакцией, без текста заметки (только длина).

export type StaffNote = {
  noteId: string;
  body: string;
  authorId: string | null;
  createdOn: Date;
  modifiedOn: Date;
  /** Заметка текущего сотрудника. */
  mine: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

export type StaffNotes = { notes: StaffNote[]; canWrite: boolean };

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

/** Код ошибки PostgreSQL: withActor бросает ошибку драйвера с полем code. */
const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

function mapDbError(error: unknown): never {
  if (error instanceof HdkError) throw error;
  const pg = pgCode(error);
  if (pg === '23514' || pg === '23503' || pg === '22P02') throw new HdkError('invalid_input');
  if (pg === '42501') throw new HdkError('forbidden');
  throw error;
}

function requireStaff(ctx: StaffContext): string {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  return ctx.actor.userId;
}

const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);
const body = z.string().trim().min(1).max(STAFF_NOTE_MAX);
const articleInput = z.strictObject({ number });
const saveInput = z.strictObject({ number, noteId: z.uuid().optional(), body });
const deleteInput = z.strictObject({ number, noteId: z.uuid() });

/** Статья по номеру с уровнем сотрудника в её пространстве; не видна: не найдено. */
async function articleAtTx(tx: Tx, value: number): Promise<{ article: ArticleRow; level: number }> {
  const article = await articleByNumberTx(tx, value);
  if (!article) throw new HdkError('not_found');
  return { article, level: await levelTx(tx, article.spaceId) };
}

/** Заметки статьи в хронологии с тем, что сотрудник может с каждой сделать. */
export async function listNotes(ctx: StaffContext, input: unknown): Promise<StaffNotes> {
  const me = requireStaff(ctx);
  const data = parse(articleInput, input);
  return withActor(ctx.actor, async (tx) => {
    const { article, level } = await articleAtTx(tx, data.number);
    const author = level >= KB_LEVELS.author;
    const notes = (await notesTx(tx, article.articleId)).map((note) => {
      const mine = note.authorId === me;
      return { noteId: note.noteId, body: note.body, authorId: note.authorId, createdOn: note.createdOn, modifiedOn: note.modifiedOn, mine, canEdit: mine && author, canDelete: (mine && author) || level >= KB_LEVELS.manager };
    });
    return { notes, canWrite: author };
  });
}

/** Новая заметка (уровень 2) или новый текст своей заметки. */
export async function saveNote(ctx: StaffContext, input: unknown): Promise<{ noteId: string; created: boolean }> {
  const me = requireStaff(ctx);
  const data = parse(saveInput, input);
  try {
    return await withActor(ctx.actor, async (tx) => {
      const { article, level } = await articleAtTx(tx, data.number);
      if (level < KB_LEVELS.author) throw new HdkError('forbidden');
      if (!data.noteId) {
        const noteId = await insertNoteTx(tx, article.articleId, data.body);
        await writeAudit(tx, { action: 'kb.staff_note_saved', objectType: 'kb_staff_note', objectId: noteId, diff: { number: article.number, created: true, length: [...data.body].length } });
        return { noteId, created: true };
      }
      const note = await noteByIdTx(tx, data.noteId);
      if (!note || note.articleId !== article.articleId) throw new HdkError('not_found');
      if (note.authorId !== me) throw new HdkError('forbidden');
      if (!(await updateNoteTx(tx, note.noteId, data.body))) throw new HdkError('forbidden');
      await writeAudit(tx, { action: 'kb.staff_note_saved', objectType: 'kb_staff_note', objectId: note.noteId, diff: { number: article.number, created: false, length: [...data.body].length } });
      return { noteId: note.noteId, created: false };
    });
  } catch (error) {
    mapDbError(error);
  }
}

/** Удаление своей заметки (уровень 2) или чужой (уровень 5). */
export async function deleteNote(ctx: StaffContext, input: unknown): Promise<void> {
  const me = requireStaff(ctx);
  const data = parse(deleteInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const { article, level } = await articleAtTx(tx, data.number);
      const note = await noteByIdTx(tx, data.noteId);
      if (!note || note.articleId !== article.articleId) throw new HdkError('not_found');
      const own = note.authorId === me;
      if (!((own && level >= KB_LEVELS.author) || level >= KB_LEVELS.manager)) throw new HdkError('forbidden');
      if (!(await deleteNoteTx(tx, note.noteId))) throw new HdkError('forbidden');
      await writeAudit(tx, { action: 'kb.staff_note_deleted', objectType: 'kb_staff_note', objectId: note.noteId, diff: { number: article.number, authorId: note.authorId, own } });
    });
  } catch (error) {
    mapDbError(error);
  }
}
