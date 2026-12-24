export type ThreadFilter = 'all' | 'dialog' | 'note' | 'files';
export type ThreadItem = { kind: 'dialog' | 'event' | 'note'; files: number };

export function threadRows<T extends ThreadItem>(rows: readonly T[], filter: ThreadFilter): readonly T[] {
  if (filter === 'all') return rows;
  return rows.filter((row) => filter === 'files' ? row.files > 0 : row.kind === filter);
}

// Текст и файлы общей формы заметки переходят в ответ только после явного выбора.
export function needsNoteReview(internal: boolean, nextInternal: boolean, body: string, files: number, uploading: boolean) {
  return internal && !nextInternal && (body.trim() !== '' || files > 0 || uploading);
}
