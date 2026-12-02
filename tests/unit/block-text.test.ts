import { getSchema } from '@tiptap/core';
import { Node as PmNode } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { expect, test } from 'vitest';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { qualityNodeHash } from '@/modules/hdk/quality-plan';
import { replaceBlockTextTr } from '@/ui/doc/editor/block-text';
import { toEditorJson } from '@/ui/doc/editor/convert';
import { createSolutionExtensions } from '@/ui/doc/editor/extensions';

// Решение 0244, U-I1: "Применить" вставляет текст блока, только если блок в редакторе в момент вставки тот же, что
// видела модель (хеш пересчитывается перед правкой). Иначе правка автора за время запроса пропала бы.

const schema = getSchema(createSolutionExtensions());
const p = (id: string, text: string) => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] });
const stateOf = (...blocks: unknown[]) => EditorState.create({ doc: PmNode.fromJSON(schema, toEditorJson({ version: 1, blocks } as SolutionDoc)) });
const blockJson = (state: EditorState, id: string) => {
  let out: unknown = null;
  state.doc.descendants((node) => {
    if (node.attrs.id === id && node.type.name === 'paragraph') out = node.toJSON();
    return out === null;
  });
  return out;
};

test('блок тот же: текст заменён целиком', () => {
  const state = stateOf(p('p000000001', 'Старый текст'), p('p000000002', 'Другой'));
  const hash = qualityNodeHash(blockJson(state, 'p000000001'));
  const tr = replaceBlockTextTr(state, 'p000000001', 'Новый текст', hash);
  expect(tr).not.toBeNull();
  const next = state.apply(tr!);
  expect(next.doc.textBetween(0, next.doc.content.size, '\n')).toBe('Новый текст\nДругой');
});

test('автор успел изменить блок после проверки хеша: вставки нет, его текст на месте', () => {
  const state = stateOf(p('p000000001', 'Старый текст'));
  const hash = qualityNodeHash(blockJson(state, 'p000000001'));
  // Автор дописал слово, пока шёл запрос к серверу.
  const edited = state.apply(state.tr.insertText(' и правка автора', state.doc.content.size - 1));
  expect(replaceBlockTextTr(edited, 'p000000001', 'Новый текст', hash)).toBeNull();
  expect(replaceBlockTextTr(edited, 'p000000404', 'Новый текст', hash)).toBeNull();
  expect(replaceBlockTextTr(edited, 'p000000001', '', qualityNodeHash(blockJson(edited, 'p000000001')))).toBeNull();
});
