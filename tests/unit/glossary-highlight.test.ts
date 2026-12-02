import { getSchema } from '@tiptap/core';
import { Node as PmNode } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, test } from 'vitest';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { matchGlossary, type GlossaryTerm } from '@/modules/hdk/glossary-match';
import { toEditorJson } from '@/ui/doc/editor/convert';
import { createSolutionExtensions } from '@/ui/doc/editor/extensions';
import { GlossaryHighlight, glossaryHitAt, glossaryHits, glossaryPlugin, glossaryPluginKey, replaceGlossaryAtCursor, replaceGlossaryHit, setGlossary } from '@/ui/doc/editor/glossary-highlight';

// Веха K5, поток Б, задача 6 (UX-W-15; решение 9 плана K5): подсветка терминов не по глоссарию в редакторе. Позиции
// оформления берутся из matchGlossary (задача 0) по тексту блока: текст с отметкой code, блок кода и адреса не
// подсвечиваются, текст ссылки подсвечивается, замена одним нажатием сохраняет отметки и есть только у точной формы.

const schema = getSchema(createSolutionExtensions());
const TERMS: GlossaryTerm[] = [{ termId: 't-order', terms: { ru: 'заказ' }, allowed: { ru: ['заявка на доработку'] }, forbidden: { ru: ['заявка'] }, note: 'Документ клиента' }];

const text = (value: string, marks?: { type: string; attrs?: Record<string, unknown> }[]) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const p = (id: string, ...content: unknown[]) => ({ type: 'paragraph', attrs: { id }, content });
const docOf = (...blocks: unknown[]) => PmNode.fromJSON(schema, toEditorJson({ version: 1, blocks } as SolutionDoc));
const link = (href: string) => [{ type: 'link', attrs: { href } }];

/** Состояние редактора с плагином подсветки и глоссарием. */
function stateOf(doc: PmNode, terms: readonly GlossaryTerm[] = TERMS): EditorState {
  return EditorState.create({ doc, plugins: [glossaryPlugin({ terms, locale: 'ru' })] });
}
const decorated = (state: EditorState) =>
  glossaryPluginKey
    .getState(state)!
    .decorations.find()
    .map((d) => state.doc.textBetween(d.from, d.to));

describe('позиции подсветки', () => {
  test('позиции совпадают с matchGlossary по тексту блока, форма с окончанием без замены', () => {
    const line = 'Создайте заявку, затем Заявка уйдёт менеджеру. Заявка на доработку не термин.';
    const doc = docOf(p('p1', text(line)));
    const hits = glossaryHits(doc, 'ru', TERMS);
    const expected = matchGlossary(line, 'ru', TERMS);
    expect(hits.map(({ from, to, found, replacement }) => ({ from: from - 1, to: to - 1, found, replacement }))).toEqual(expected.map(({ start, end, found, replacement }) => ({ from: start, to: end, found, replacement })));
    expect(hits.map((hit) => [doc.textBetween(hit.from, hit.to), hit.replacement, hit.termId])).toEqual([
      ['заявку', null, 't-order'],
      ['Заявка', 'Заказ', 't-order'],
    ]);
  });

  test('код, блок кода и адреса не подсвечиваются, текст ссылки подсвечивается', () => {
    const doc = docOf(
      p('p1', text('Поле '), text('заявка', [{ type: 'code' }]), text(' в коде, адрес https://smartup.uz/заявка и www.example.com/заявка')),
      { type: 'codeBlock', attrs: { id: 'c1' }, content: [text('select * from заявка')] },
      p('p2', text('Откройте '), text('заявка', link('https://example.com/zayavka')), text(' по ссылке')),
    );
    const hits = glossaryHits(doc, 'ru', TERMS);
    expect(hits).toHaveLength(1);
    expect(doc.resolve(hits[0]!.from).parent.attrs.id).toBe('p2');
    expect(doc.textBetween(hits[0]!.from, hits[0]!.to)).toBe('заявка');
  });

  test('перевод строки, шаги, ячейки таблицы и заголовок сворачиваемого блока', () => {
    const doc = docOf(
      p('p1', text('Первая строка'), { type: 'hardBreak' }, text('заявка во второй')),
      { type: 'step', attrs: { id: 's1' }, content: [p('s1p', text('Проведите заявка'))] },
      { type: 'table', attrs: { id: 't1' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [p('cell1', text('заявка'))] }] }] },
      { type: 'details', attrs: { id: 'd1' }, content: [{ type: 'detailsSummary', content: [text('Если заявка не ушла')] }, p('d1p', text('Текст'))] },
    );
    const hits = glossaryHits(doc, 'ru', TERMS);
    expect(hits.map((hit) => [doc.resolve(hit.from).parent.type.name, doc.textBetween(hit.from, hit.to)])).toEqual([
      ['paragraph', 'заявка'],
      ['paragraph', 'заявка'],
      ['paragraph', 'заявка'],
      ['detailsSummary', 'заявка'],
    ]);
  });
});

describe('плагин и замена', () => {
  test('расширение подсветки входит в набор редактора с глоссарием страницы', () => {
    expect(createSolutionExtensions({ glossary: { terms: TERMS, locale: 'ru' } }).map((extension) => extension.name)).toContain('glossaryHighlight');
  });

  test('оформление пересчитывается после правки и после смены глоссария', () => {
    let state = stateOf(docOf(p('p1', text('Заявка первая')), p('p2', text('Без терминов'))));
    expect(decorated(state)).toEqual(['Заявка']);
    // Правка другого блока: подсветка первого остаётся на месте, новая находка во втором.
    const end = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize - 1;
    state = state.apply(state.tr.insertText(' и заявка', end));
    expect(decorated(state)).toEqual(['Заявка', 'заявка']);
    // Буква перед словом: оно больше не вариант глоссария (целое слово), подсветка уходит.
    const first = glossaryHits(state.doc, 'ru', TERMS)[0]!;
    state = state.apply(state.tr.insertText('х', first.from));
    expect(decorated(state)).toEqual(['заявка']);
    // Пустой глоссарий метой транзакции: подсветки нет.
    state = state.apply(setGlossary(state.tr, { terms: [], locale: 'ru' }));
    expect(decorated(state)).toEqual([]);
  });

  test('находка под курсором и замена одной транзакцией с сохранением ссылки и регистра', () => {
    let state = stateOf(docOf(p('p1', text('Откройте '), text('Заявка', [...link('https://example.com/a'), { type: 'bold' }]), text(' сейчас'))));
    const hit = glossaryHits(state.doc, 'ru', TERMS)[0]!;
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, hit.from + 2)));
    expect(glossaryHitAt(state)).toMatchObject({ found: 'Заявка', replacement: 'Заказ', term: 'заказ', note: 'Документ клиента' });
    const tr = replaceGlossaryHit(state, glossaryHitAt(state)!);
    expect(tr).not.toBeNull();
    state = state.apply(tr!);
    expect(state.doc.child(0).toJSON().content).toEqual([
      text('Откройте '),
      { type: 'text', text: 'Заказ', marks: [{ type: 'link', attrs: { href: 'https://example.com/a' } }, { type: 'bold' }] },
      text(' сейчас'),
    ]);
    expect(decorated(state)).toEqual([]);
    // Курсор вне находки: подсказки нет.
    expect(glossaryHitAt(state)).toBeNull();
  });

  test('форма с окончанием и устаревшая находка одним нажатием не заменяются', () => {
    const state = stateOf(docOf(p('p1', text('Создайте заявку'))));
    const hit = glossaryHits(state.doc, 'ru', TERMS)[0]!;
    expect(hit.replacement).toBeNull();
    expect(replaceGlossaryHit(state, hit)).toBeNull();
    // Текст на месте находки уже другой (правка после показа подсказки).
    const stale = { ...hit, replacement: 'заказ', found: 'заявка' };
    expect(replaceGlossaryHit(state, stale)).toBeNull();
  });
});

test('U-I3: тот же глоссарий новым массивом (обновление страницы) не пересчитывает оформление документа', () => {
  const state = stateOf(docOf(p('p000000001', text('Создайте заявка'))));
  const before = glossaryPluginKey.getState(state)!.decorations;
  const same = state.apply(setGlossary(state.tr, { terms: structuredClone(TERMS), locale: 'ru' }));
  expect(glossaryPluginKey.getState(same)!.decorations).toBe(before);
  // Другой термин или язык пересчитывает.
  const other = state.apply(setGlossary(state.tr, { terms: [{ ...TERMS[0]!, forbidden: { ru: ['создайте'] } }], locale: 'ru' }));
  expect(glossaryPluginKey.getState(other)!.decorations).not.toBe(before);
  expect(decorated(other)).toEqual(['Создайте']);
});

test('U-I4: замена с клавиатуры (Alt+Enter) словом под курсором, в том числе в пункте списка', () => {
  const list = { type: 'bulletList', attrs: { id: 'list000001' }, content: [{ type: 'listItem', content: [p('item000001', text('Создайте заявка'))] }] };
  let state = stateOf(docOf(list));
  const hit = glossaryHits(state.doc, 'ru', TERMS)[0]!;
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, hit.from + 2)));
  // Сочетание объявлено расширением: обработчик берёт состояние и отправляет транзакцию редактора.
  const shortcuts = (GlossaryHighlight.config.addKeyboardShortcuts as unknown as (this: unknown) => Record<string, (props: unknown) => boolean>).call({
    editor: { state, view: { dispatch: (tr: Parameters<EditorState['apply']>[0]) => (state = state.apply(tr)) } },
  });
  expect(Object.keys(shortcuts)).toContain('Alt-Enter');
  expect(shortcuts['Alt-Enter']!({})).toBe(true);
  expect(state.doc.textContent).toBe('Создайте заказ');
  // Курсор не на находке: сочетание ничего не делает и не мешает другим.
  expect(replaceGlossaryAtCursor(state, () => undefined)).toBe(false);
});

test('U-M1: отметка code на подсвеченном слове снимает подсветку, снятие отметки возвращает', () => {
  let state = stateOf(docOf(p('p000000001', text('Создайте заявка сейчас'))));
  const hit = glossaryHits(state.doc, 'ru', TERMS)[0]!;
  const code = state.schema.marks.code!.create();
  state = state.apply(state.tr.addMark(hit.from, hit.to, code));
  expect(decorated(state)).toEqual([]);
  state = state.apply(state.tr.removeMark(hit.from, hit.to, code));
  expect(decorated(state)).toEqual(['заявка']);
});
