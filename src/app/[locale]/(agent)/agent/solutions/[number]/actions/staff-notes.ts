'use server';

import { isHdkError } from '@/modules/hdk/api/errors';
import { deleteNote, saveNote } from '@/modules/hdk/api/staff-notes';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия заметок для сотрудников (веха K1, задача 7; KB-38; решение 0207). Права, данные и журнал аудита проверяет
// модуль hdk (api/staff-notes.ts); итог кодом, панель обновляет страницу сама.

export type NoteActionResult = { ok: true } | { ok: false; code: string };

async function attempt(run: () => Promise<unknown>): Promise<NoteActionResult> {
  try {
    await run();
    return { ok: true };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code };
  }
}

export async function saveNoteAction(input: unknown): Promise<NoteActionResult> {
  const staff = await requireStaffActor();
  return attempt(() => saveNote(staff, input));
}

export async function deleteNoteAction(input: unknown): Promise<NoteActionResult> {
  const staff = await requireStaffActor();
  return attempt(() => deleteNote(staff, input));
}
