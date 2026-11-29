import { getSchema } from '@tiptap/core';
import { Node as PmNode } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { expect, test } from 'vitest';
import { createSolutionExtensions } from '@/ui/doc/editor/extensions';
import { filterSlashItems, slashKey, slashMenuPlugin, type SlashItem } from '@/ui/doc/editor/slash-menu';

// Команда "/" (веха K1, задача 1; UX-W-13; план K1, решение 17): "/" в начале пустого абзаца открывает список блоков с
// поиском по названию; стрелки, Enter и Escape обрабатывает тот же модуль. Состояние списка проверяется на модели.

const schema = getSchema(createSolutionExtensions());
const items: SlashItem[] = [
  { key: 'step', label: 'Шаг', run: () => {} },
  { key: 'table', label: 'Таблица', run: () => {} },
  { key: 'codeBlock', label: 'Текст ошибки или код', keywords: 'code ora', run: () => {} },
];

function start(text: string, inStep = false): EditorState {
  const paragraph = { type: 'paragraph', attrs: { id: 'p0000000001' }, content: text ? [{ type: 'text', text }] : [] };
  const doc = PmNode.fromJSON(schema, { type: 'doc', content: [inStep ? { type: 'step', attrs: { id: 'step0000001' }, content: [paragraph] } : paragraph] });
  const state = EditorState.create({ doc, plugins: [slashMenuPlugin(() => items, () => {})] });
  return state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)));
}
const type = (state: EditorState, text: string) => state.apply(state.tr.insertText(text));

test('slash at the start of an empty paragraph opens the list, other text closes it', () => {
  expect(slashKey.getState(start(''))!.active).toBe(false);
  const opened = type(start(''), '/');
  expect(slashKey.getState(opened)).toMatchObject({ active: true, query: '', index: 0 });
  expect(slashKey.getState(type(opened, 'та'))).toMatchObject({ active: true, query: 'та' });
  // "/" не в начале абзаца или абзац уже с текстом: списка нет.
  expect(slashKey.getState(type(start('Текст'), '/'))!.active).toBe(false);
  // Курсор ушёл из абзаца с "/": список закрыт.
  const moved = opened.apply(opened.tr.setSelection(TextSelection.create(opened.doc, 1)));
  expect(slashKey.getState(moved)!.active).toBe(false);
});

test('escape closes the list until the paragraph changes', () => {
  const opened = type(start(''), '/');
  const dismissed = opened.apply(opened.tr.setMeta(slashKey, { type: 'dismiss' }));
  expect(slashKey.getState(dismissed)!.active).toBe(false);
  expect(slashKey.getState(type(dismissed, 'т'))!.active).toBe(false);
});

test('arrows move the selected item and a new query starts from the first', () => {
  const opened = type(start(''), '/');
  const moved = opened.apply(opened.tr.setMeta(slashKey, { type: 'move', index: 2 }));
  expect(slashKey.getState(moved)!.index).toBe(2);
  expect(slashKey.getState(type(moved, 'ш'))!.index).toBe(0);
});

test('search by label and keywords, case does not matter', () => {
  expect(filterSlashItems(items, '').map((item) => item.key)).toEqual(['step', 'table', 'codeBlock']);
  expect(filterSlashItems(items, 'ТАБ').map((item) => item.key)).toEqual(['table']);
  expect(filterSlashItems(items, 'ora').map((item) => item.key)).toEqual(['codeBlock']);
  expect(filterSlashItems(items, 'видео')).toEqual([]);
});
