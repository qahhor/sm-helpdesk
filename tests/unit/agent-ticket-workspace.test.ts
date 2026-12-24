import { expect, test } from 'vitest';
import { needsNoteReview, threadRows } from '@/app/[locale]/(agent)/agent/tickets/[number]/workspace';

test('в ответ нельзя случайно перенести текст заметки или файл без текста', () => {
  expect(needsNoteReview(true, false, 'Внутреннее', 0, false)).toBe(true);
  expect(needsNoteReview(true, false, '', 1, false)).toBe(true);
  expect(needsNoteReview(true, false, '', 0, true)).toBe(true);
  expect(needsNoteReview(true, false, '   ', 0, false)).toBe(false);
  expect(needsNoteReview(false, true, 'Черновик', 1, true)).toBe(false);
  expect(needsNoteReview(true, true, 'Текст', 0, false)).toBe(false);
});

test('диалог исключает служебные события и заметки, файлы остаются при своих записях', () => {
  const rows = [
    { kind: 'dialog', files: 0 },
    { kind: 'event', files: 0 },
    { kind: 'note', files: 2 },
    { kind: 'dialog', files: 1 },
  ] as const;
  expect(threadRows(rows, 'all')).toEqual(rows);
  expect(threadRows(rows, 'dialog')).toEqual([rows[0], rows[3]]);
  expect(threadRows(rows, 'note')).toEqual([rows[2]]);
  expect(threadRows(rows, 'files')).toEqual([rows[2], rows[3]]);
});
