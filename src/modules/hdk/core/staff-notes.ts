import 'server-only';
import { asc, eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { STAFF_NOTES_LIMIT } from '../pref';
import { kbStaffNotes } from '../schema';

// Модуль hdk, слой core: заметки для сотрудников внутри withActor (веха K1, задача 7; KB-38; решение 0207). Что актору
// видно и что он может менять, решают политики миграции 0153; слой api проверяет уровень ещё раз до записи, чтобы
// ответить "нет прав", а не "не найдено".

export type NoteRow = { noteId: string; articleId: string; body: string; authorId: string | null; createdOn: Date; modifiedOn: Date };

const columns = {
  noteId: kbStaffNotes.noteId,
  articleId: kbStaffNotes.articleId,
  body: kbStaffNotes.body,
  authorId: kbStaffNotes.createdBy,
  createdOn: kbStaffNotes.createdOn,
  modifiedOn: kbStaffNotes.modifiedOn,
};

/** Заметки статьи в хронологии: старая первой. */
export async function notesTx(tx: Tx, articleId: string): Promise<NoteRow[]> {
  return tx.select(columns).from(kbStaffNotes).where(eq(kbStaffNotes.articleId, articleId)).orderBy(asc(kbStaffNotes.createdOn), asc(kbStaffNotes.noteId)).limit(STAFF_NOTES_LIMIT);
}

export async function noteByIdTx(tx: Tx, noteId: string): Promise<NoteRow | null> {
  const [row] = await tx.select(columns).from(kbStaffNotes).where(eq(kbStaffNotes.noteId, noteId)).limit(1);
  return row ?? null;
}

export async function insertNoteTx(tx: Tx, articleId: string, body: string): Promise<string> {
  const [row] = await tx.insert(kbStaffNotes).values({ articleId, body }).returning({ noteId: kbStaffNotes.noteId });
  return row!.noteId;
}

/** Ложь: строку не изменила политика (чужая заметка) или её нет. */
export async function updateNoteTx(tx: Tx, noteId: string, body: string): Promise<boolean> {
  const rows = await tx.update(kbStaffNotes).set({ body }).where(eq(kbStaffNotes.noteId, noteId)).returning({ noteId: kbStaffNotes.noteId });
  return rows.length > 0;
}

export async function deleteNoteTx(tx: Tx, noteId: string): Promise<boolean> {
  const rows = await tx.delete(kbStaffNotes).where(eq(kbStaffNotes.noteId, noteId)).returning({ noteId: kbStaffNotes.noteId });
  return rows.length > 0;
}
