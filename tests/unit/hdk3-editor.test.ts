import { getSchema } from '@tiptap/core';
import { Node as PmNode } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { expect, test } from 'vitest';
import { looksLikeMarkdown, markdownHtml } from '@/modules/hdk/api/markdown-html';
import { parseTransferHtml, parseTransferInput } from '@/modules/hdk/transfer/input';
import { createSolutionExtensions } from '@/ui/doc/editor/extensions';
import { placeSlashItem, slashKey, slashMenuPlugin, type SlashItem } from '@/ui/doc/editor/slash-menu';

// План HDK3, А4: команда "/" в любом абзаце, место вставки блока, который сюда не помещается, и вставка Markdown.

const schema = getSchema(createSolutionExtensions());
const items: SlashItem[] = [
  { key: 'step', node: 'step', label: 'Шаг', run: () => {} },
  { key: 'table', node: 'table', label: 'Таблица', run: () => {} },
];
const p = (id: string, text = '') => ({ type: 'paragraph', attrs: { id }, ...(text ? { content: [{ type: 'text', text }] } : {}) });
const docOf = (...content: unknown[]) => PmNode.fromJSON(schema, { type: 'doc', content });
/** Состояние с курсором в конце абзаца с этим идентификатором. */
function at(doc: PmNode, id: string): EditorState {
  let pos = -1;
  doc.descendants((node, offset) => {
    if (node.attrs.id === id) pos = offset + 1 + node.content.size;
  });
  const state = EditorState.create({ doc, plugins: [slashMenuPlugin(() => items, () => {})] });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
}
const type = (state: EditorState, text: string) => state.apply(state.tr.insertText(text));
const names = (doc: PmNode) => doc.content.content.map((node) => node.type.name);

test('"/" открывает список внутри шага, списка и после пробела в тексте', () => {
  const step = at(docOf({ type: 'step', attrs: { id: 's000000001' }, content: [p('p000000001')] }), 'p000000001');
  expect(slashKey.getState(type(step, '/таб'))).toMatchObject({ active: true, query: 'таб' });
  const inline = type(at(docOf(p('p000000001', 'Сверьте остаток ')), 'p000000001'), '/таб');
  expect(slashKey.getState(inline)).toMatchObject({ active: true, query: 'таб' });
  // Диапазон удаления начинается с "/", текст перед ним остаётся.
  const { from, to } = slashKey.getState(inline)!;
  expect(inline.doc.textBetween(from, to)).toBe('/таб');
});

test('дробь, адрес и косая черта в середине слова список не открывают', () => {
  for (const text of ['и/или', 'https://smartup.uz/', '1 / 2', 'цена /за шт'])
    expect(slashKey.getState(type(at(docOf(p('p000000001', 'Текст ')), 'p000000001'), text))!.active, text).toBe(false);
  // Курсор не в конце абзаца: правка середины фразы.
  const middle = at(docOf(p('p000000001', 'Текст конец')), 'p000000001');
  const moved = middle.apply(middle.tr.setSelection(TextSelection.create(middle.doc, 7)));
  expect(slashKey.getState(type(moved, '/'))!.active).toBe(false);
});

test('блок, который помещается, встаёт на место пустого абзаца; после текста под ним', () => {
  const empty = at(docOf(p('p000000001')), 'p000000001');
  expect(placeSlashItem(empty, 'table')).toBeNull();
  const after = at(docOf(p('p000000001', 'Текст')), 'p000000001');
  const next = after.apply(placeSlashItem(after, 'table')!);
  expect(names(next.doc)).toEqual(['paragraph', 'paragraph']);
  expect(next.doc.child(0).textContent).toBe('Текст');
  expect(next.selection.$from.index(0)).toBe(1);
});

test('таблица из шага встаёт после шага, пустой абзац "/" в шаге не остаётся', () => {
  const state = at(docOf({ type: 'step', attrs: { id: 's000000001' }, content: [p('p000000001', 'Откройте'), p('p000000002')] }, p('p000000003', 'Дальше')), 'p000000002');
  const next = state.apply(placeSlashItem(state, 'table')!);
  expect(names(next.doc)).toEqual(['step', 'paragraph', 'paragraph']);
  expect(next.doc.child(0).childCount).toBe(1);
  expect(next.selection.$from.index(0)).toBe(1);
  expect(next.selection.$from.parent.content.size).toBe(0);
  // Единственный абзац шага не удаляется: шаг без текста схема не допускает.
  const single = at(docOf({ type: 'step', attrs: { id: 's000000001' }, content: [p('p000000001')] }), 'p000000001');
  expect(names(single.apply(placeSlashItem(single, 'step')!).doc)).toEqual(['step', 'paragraph']);
});

test('вкладки внутрь сворачиваемого блока не вкладываются', () => {
  const doc = docOf({ type: 'details', attrs: { id: 'd000000001' }, content: [{ type: 'detailsSummary' }, p('p000000001')] });
  const state = at(doc, 'p000000001');
  expect(names(state.apply(placeSlashItem(state, 'tabs')!).doc)).toEqual(['details', 'paragraph']);
});

test('Markdown узнаётся по разметке, обычный текст и письмо нет', () => {
  for (const text of ['## Что сделать\nОткройте склад', '```json\n{}\n```', '| Поле | Тип |\n|---|---|\n| id | string |', '- раз\n- два', '1. Откройте\n2. Сверьте', 'См. [инструкцию](https://smartup.uz/a)'])
    expect(looksLikeMarkdown(text), text).toBe(true);
  for (const text of ['', 'Обычный текст', 'Заказ #15 не проведён', '- одно тире в начале', 'a | b', '1. Один пункт', 'Цена 2*3*4', 'https://smartup.uz/a_b_c'])
    expect(looksLikeMarkdown(text), text).toBe(false);
});

test('вставленный Markdown даёт те же блоки, что импорт файла', async () => {
  const source = '## Поля\n\n| Поле | Тип |\n|---|---|\n| id | string |\n\n- раз\n- **два**\n\n```json\n{"a":1}\n```\n\n> Важно\n';
  const shape = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, inner) => (key === 'id' ? undefined : inner)));
  const [file] = await parseTransferInput({ filename: 'a.md', bytes: new TextEncoder().encode(source) });
  const pasted = parseTransferHtml(markdownHtml(source), 'a.html');
  expect(shape(pasted.document)).toEqual(shape(file!.document));
  expect(file!.document.blocks.map((block) => block.type)).toEqual(['heading', 'table', 'bulletList', 'codeBlock', 'callout']);
});
