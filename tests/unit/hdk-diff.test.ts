import { expect, test } from 'vitest';
import { diffDocs, diffWords } from '@/modules/hdk/diff';
import type { Block, SolutionDoc } from '@/modules/hdk/doc-schema';

// Поблочная разница версий (веха K1, задача 2; KB-02, UX-W-17): блоки по устойчивым идентификаторам, слова внутри
// изменённого блока. Чистая функция без зависимостей: её же берёт экран проверки рецензентом K2.

const p = (id: string, text: string): Block => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] });
const doc = (...blocks: Block[]): SolutionDoc => ({ version: 1, blocks });

test('added, removed, changed and moved blocks by stable id', () => {
  const before = doc(p('a', 'Откройте раздел'), p('b', 'Нажмите кнопку'), p('c', 'Проверьте остаток'), p('d', 'Удаляемый абзац'));
  const after = doc(p('c', 'Проверьте остаток'), p('a', 'Откройте раздел'), p('b', 'Нажмите синюю кнопку'), p('e', 'Новый абзац'));
  const result = diffDocs(before, after);
  const kinds = Object.fromEntries(result.entries.map((entry) => [entry.id, entry.kind]));
  expect(kinds).toEqual({ a: 'same', b: 'changed', c: 'moved', d: 'removed', e: 'added' });
  expect(result.counts).toEqual({ added: 1, removed: 1, changed: 1, moved: 1 });
  expect(result.empty).toBe(false);
  // Порядок: новый документ, удалённый блок сразу после блока, за которым стоял в прежнем (d стоял за c).
  expect(result.entries.map((entry) => entry.id)).toEqual(['c', 'd', 'a', 'b', 'e']);
});

test('word level changes inside a paragraph', () => {
  const result = diffDocs(doc(p('a', 'Нажмите кнопку Сохранить внизу')), doc(p('a', 'Нажмите синюю кнопку Записать внизу')));
  const entry = result.entries[0]!;
  expect(entry.kind).toBe('changed');
  if (entry.kind !== 'changed') throw new Error('нет изменения');
  const added = entry.words.filter((w) => w.kind === 'added').map((w) => w.text.trim());
  const removed = entry.words.filter((w) => w.kind === 'removed').map((w) => w.text.trim());
  expect(added.filter(Boolean)).toEqual(['синюю', 'Записать']);
  expect(removed.filter(Boolean)).toEqual(['Сохранить']);
  // Склейка частей без удалённых даёт новый текст, без добавленных прежний.
  expect(entry.words.filter((w) => w.kind !== 'removed').map((w) => w.text).join('')).toBe('Нажмите синюю кнопку Записать внизу');
  expect(entry.words.filter((w) => w.kind !== 'added').map((w) => w.text).join('')).toBe('Нажмите кнопку Сохранить внизу');
});

test('identical documents give an empty diff', () => {
  const a = doc(p('a', 'Один'), p('b', 'Два'));
  const result = diffDocs(a, structuredClone(a));
  expect(result.empty).toBe(true);
  expect(result.counts).toEqual({ added: 0, removed: 0, changed: 0, moved: 0 });
  expect(result.entries.every((entry) => entry.kind === 'same')).toBe(true);
  expect(diffWords('без изменений', 'без изменений').every((w) => w.kind === 'same')).toBe(true);
});

test('diff of documents with tables and nested lists', () => {
  const table = (cell: string): Block => ({
    type: 'table',
    attrs: { id: 't' },
    content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [{ type: 'paragraph', attrs: { id: 'tc' }, content: [{ type: 'text', text: cell }] }] }] }],
  });
  const list = (inner: string): Block => ({
    type: 'bulletList',
    attrs: { id: 'l' },
    content: [
      {
        type: 'listItem',
        content: [
          { type: 'paragraph', attrs: { id: 'l1' }, content: [{ type: 'text', text: 'Верхний пункт' }] },
          { type: 'bulletList', attrs: { id: 'l2' }, content: [{ type: 'listItem', content: [{ type: 'paragraph', attrs: { id: 'l3' }, content: [{ type: 'text', text: inner }] }] }] },
        ],
      },
    ],
  });
  const result = diffDocs(doc(table('Склад 1'), list('Вложенный пункт')), doc(table('Склад 2'), list('Вложенный пункт')));
  expect(result.entries.map((entry) => [entry.id, entry.kind])).toEqual([
    ['t', 'changed'],
    ['l', 'same'],
  ]);
  const entry = result.entries[0]!;
  if (entry.kind !== 'changed') throw new Error('нет изменения');
  expect(entry.words.filter((w) => w.kind === 'added').map((w) => w.text)).toEqual(['2']);
  // Изменился только текст вложенного списка: блок изменён, слова показывают где.
  const nested = diffDocs(doc(list('Вложенный пункт')), doc(list('Вложенный пункт два')));
  expect(nested.entries[0]!.kind).toBe('changed');
});

test('a change without text (other image, cell span) is still a change', () => {
  const image = (fileId: string): Block => ({ type: 'image', attrs: { id: 'i', fileId, alt: null } });
  const result = diffDocs(doc(image('0193a1b2-0000-7000-8000-000000000001')), doc(image('0193a1b2-0000-7000-8000-000000000002')));
  expect(result.entries[0]!.kind).toBe('changed');
  expect(result.empty).toBe(false);
});
