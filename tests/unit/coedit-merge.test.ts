import { describe, expect, test } from 'vitest';
import { baseHashes, blockHash, mergeDraft, type MergeSide } from '@/modules/hdk/coedit-merge';

// Правка статьи вдвоём (план EXT1-4, шаг 4c; решение 0346): сохранение по блокам верхнего уровня. Клиент присылает
// свой документ и отпечатки основы, от которой правил; сервер переносит в текущий черновик только блоки, которые
// клиент изменил, если их не изменил и не занял другой. Конфликт называется блоками, ничего не затирается.

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const side = (title: string, ...blocks: ReturnType<typeof p>[]): MergeSide => ({ title, doc: { version: 1, blocks }, fields: { summary: 'Коротко', changeNote: '', productVersion: null } });

describe('отпечаток блока', () => {
  test('не зависит от порядка ключей (jsonb хранит их по-своему)', () => {
    expect(blockHash({ type: 'paragraph', attrs: { id: 'a0000001' } })).toBe(blockHash({ attrs: { id: 'a0000001' }, type: 'paragraph' }));
    expect(blockHash(p('a0000001', 'x'))).not.toBe(blockHash(p('a0000001', 'y')));
  });
});

describe('слияние', () => {
  const base = side('Заголовок', p('a0000001', 'Первый'), p('b0000001', 'Второй'), p('c0000001', 'Третий'));
  const hashes = baseHashes(base);

  test('разные блоки двух авторов: оба изменения в итоге', () => {
    const current = side('Заголовок', p('a0000001', 'Первый, правка Анны'), p('b0000001', 'Второй'), p('c0000001', 'Третий'));
    const mine = side('Заголовок', p('a0000001', 'Первый'), p('b0000001', 'Второй'), p('c0000001', 'Третий, правка Бориса'));
    const result = mergeDraft(current, mine, hashes, new Set());
    expect(result.status).toBe('merged');
    if (result.status !== 'merged') return;
    expect(result.side.doc.blocks.map((b) => (b as ReturnType<typeof p>).content[0]!.text)).toEqual(['Первый, правка Анны', 'Второй', 'Третий, правка Бориса']);
  });

  test('один и тот же блок изменили оба: конфликт по этому блоку, ничего не затёрто', () => {
    const current = side('Заголовок', p('a0000001', 'Анна'), p('b0000001', 'Второй'), p('c0000001', 'Третий'));
    const mine = side('Заголовок', p('a0000001', 'Борис'), p('b0000001', 'Второй'), p('c0000001', 'Третий'));
    expect(mergeDraft(current, mine, hashes, new Set())).toEqual({ status: 'conflict', blocks: ['a0000001'] });
  });

  test('блок, занятый другим автором, не меняется', () => {
    const mine = side('Заголовок', p('a0000001', 'Первый'), p('b0000001', 'Второй, Борис'), p('c0000001', 'Третий'));
    expect(mergeDraft(base, mine, hashes, new Set(['b0000001']))).toEqual({ status: 'conflict', blocks: ['b0000001'] });
    // Неизменённый занятый блок не мешает.
    expect(mergeDraft(base, mine, hashes, new Set(['a0000001'])).status).toBe('merged');
  });

  test('новый блок встаёт после своего соседа, удалённый уходит, чужой новый остаётся', () => {
    const current = side('Заголовок', p('a0000001', 'Первый'), p('n0000001', 'Новый Анны'), p('b0000001', 'Второй'), p('c0000001', 'Третий'));
    const mine = side('Заголовок', p('a0000001', 'Первый'), p('b0000001', 'Второй'), p('m0000001', 'Новый Бориса'));
    const result = mergeDraft(current, mine, hashes, new Set());
    expect(result.status).toBe('merged');
    if (result.status !== 'merged') return;
    expect(result.side.doc.blocks.map((b) => b.attrs.id)).toEqual(['a0000001', 'n0000001', 'b0000001', 'm0000001']);
  });

  test('удаление блока, который другой успел изменить: конфликт', () => {
    const current = side('Заголовок', p('a0000001', 'Первый'), p('b0000001', 'Второй, Анна'), p('c0000001', 'Третий'));
    const mine = side('Заголовок', p('a0000001', 'Первый'), p('c0000001', 'Третий'));
    expect(mergeDraft(current, mine, hashes, new Set())).toEqual({ status: 'conflict', blocks: ['b0000001'] });
  });

  test('заголовок и поля: берётся изменённое одной стороной, оба изменили заголовок: конфликт', () => {
    const current = side('Заголовок Анны', p('a0000001', 'Первый'), p('b0000001', 'Второй'), p('c0000001', 'Третий'));
    const mine = { ...base, fields: { ...base.fields, summary: 'Коротко, Борис' } };
    const merged = mergeDraft(current, mine, hashes, new Set());
    expect(merged.status === 'merged' && [merged.side.title, merged.side.fields.summary]).toEqual(['Заголовок Анны', 'Коротко, Борис']);
    expect(mergeDraft(current, { ...mine, title: 'Заголовок Бориса' }, hashes, new Set())).toEqual({ status: 'conflict', blocks: ['$title'] });
  });
});
