import { expect, test } from 'vitest';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { blockHash, blockStates } from '@/modules/hdk/translation-view';

// Состояния блоков перевода рядом с оригиналом (веха K5, задача 1; KB-05, KB-22, UX-W-06; решение 2 плана K5).
// "На что смотреть при проверке", пункт 1: блок, изменённый и в оригинале, и человеком в переводе, это outdated.

const p = (id: string, text: string) => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] });
const doc = (...blocks: object[]) => ({ version: 1, blocks }) as unknown as SolutionDoc;

const SOURCE = doc(p('p000000001', 'Откройте раздел'), p('p000000002', 'Нажмите «Сохранить»'), p('p000000003', 'Готово'), p('p000000004', '2026'), p('p000000005', 'Старый абзац'));
const ORIGINAL = doc(p('p000000001', 'Откройте раздел'), p('p000000002', 'Нажмите «Сохранить» внизу'), p('p000000003', 'Готово'), p('p000000004', '2026'), p('p000000006', 'Новый абзац'));
// Машинный перевод SOURCE: блоки 1-3 переведены, число одинаково на всех языках.
const MACHINE = doc(p('p000000001', 'Bo‘limni oching'), p('p000000002', '«Saqlash» tugmasini bosing'), p('p000000003', 'Tayyor'), p('p000000004', '2026'), p('p000000005', 'Eski xatboshi'));
const machineHashes = Object.fromEntries(MACHINE.blocks.map((block) => [block.attrs.id, blockHash(block)]));

const stateOf = (rows: { blockId: string; state: string }[]) => Object.fromEntries(rows.map((row) => [row.blockId, row.state]));

test('пять состояний: совпадает, устарел, машинный, правлен человеком, нет в переводе', () => {
  const translation = doc(MACHINE.blocks[0], MACHINE.blocks[1], p('p000000003', 'Tayyor!'), MACHINE.blocks[3], MACHINE.blocks[4]);
  const rows = blockStates({ original: ORIGINAL, source: SOURCE, translation, machineHashes });
  expect(stateOf(rows)).toEqual({
    p000000001: 'machine',
    // Изменился в оригинале после перевода.
    p000000002: 'outdated',
    p000000003: 'edited',
    // Текст на всех языках одинаков.
    p000000004: 'same',
    // Блока оригинала в переводе нет.
    p000000006: 'new',
    // Блок перевода, которого в оригинале больше нет: перевод отстал.
    p000000005: 'outdated',
  });
  // Порядок строк: блоки оригинала, затем блоки, которые остались только в переводе.
  expect(rows.map((row) => row.blockId)).toEqual(['p000000001', 'p000000002', 'p000000003', 'p000000004', 'p000000006', 'p000000005']);
});

test('пункт 1: блок, изменённый и в оригинале, и человеком в переводе, устарел', () => {
  const translation = doc(MACHINE.blocks[0], p('p000000002', '«Saqlash» tugmasini pastda bosing'), ...MACHINE.blocks.slice(2));
  expect(stateOf(blockStates({ original: ORIGINAL, source: SOURCE, translation, machineHashes })).p000000002).toBe('outdated');
});

test('без машинных хешей (перевод сотрудника или подтверждённый) блоки правлены или совпадают; источник неизвестен: устаревших нет', () => {
  const rows = stateOf(blockStates({ original: ORIGINAL, source: null, translation: MACHINE, machineHashes: null }));
  expect(rows).toMatchObject({ p000000001: 'edited', p000000002: 'edited', p000000004: 'same', p000000006: 'new', p000000005: 'outdated' });
});

test('черновик сотрудника копией оригинала: непереведённые блоки совпадают с оригиналом', () => {
  const rows = stateOf(blockStates({ original: ORIGINAL, source: ORIGINAL, translation: ORIGINAL, machineHashes: null }));
  expect(Object.values(rows)).toEqual(['same', 'same', 'same', 'same', 'same']);
});

test('хеш блока не зависит от порядка ключей (jsonb в базе их переставляет) и меняется с текстом', () => {
  const a = { type: 'paragraph', attrs: { id: 'p000000001' }, content: [{ type: 'text', text: 'A', marks: [{ type: 'bold' }] }] };
  const b = { content: [{ marks: [{ type: 'bold' }], text: 'A', type: 'text' }], attrs: { id: 'p000000001' }, type: 'paragraph' };
  expect(blockHash(a as never)).toBe(blockHash(b as never));
  expect(blockHash(a as never)).not.toBe(blockHash({ ...a, content: [{ type: 'text', text: 'B' }] } as never));
  expect(blockHash(a as never)).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
});
