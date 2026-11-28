import { expect, test } from 'vitest';
import { rankSimilar, titleWords } from '@/modules/hdt/similar';

// Похожие обращения (волна 9, задача 2; FR-AG-05, FR-AGT-03; решения 5 и 6 плана W9). Общий подсчёт слов для блока на
// странице обращения и для инструмента MCP similar_tickets: слова темы от 4 знаков без учёта регистра, ранжирование по
// числу общих слов, совпадения по сигнатуре впереди и без повторов.

type Row = { ticketId: string; title: string };
const row = (ticketId: string, title: string): Row => ({ ticketId, title });
const ids = (rows: Row[]) => rows.map((r) => r.ticketId);

test('words ignore case and tokens shorter than 4 letters', () => {
  expect([...titleWords('Отчёт ОТЧЁТ по складу: не грузится 404, код E12 и Ошибка2')].sort()).toEqual(['ошибка2', 'отчёт', 'грузится', 'складу'].sort());
  expect(titleWords('a bb ccc')).toEqual(new Set());
  // Не больше 50 слов темы, как у инструмента MCP до волны.
  expect(titleWords(Array.from({ length: 80 }, (_, i) => `слово${i}`).join(' ')).size).toBe(50);
});

test('ranking orders by shared words and drops zero overlap', () => {
  const byModule = [row('one', 'накладная не проводится'), row('none', 'другая тема совсем'), row('two', 'накладная склада не проводится'), row('same', 'Склад накладная')];
  const ranked = rankSimilar({ baseTitle: 'Накладная склада не проводится', bySignature: [], byModule, title: (r) => r.title, max: 10 });
  expect(ids(ranked)).toEqual(['two', 'one', 'same']);
  // При равном счёте порядок строк сохраняется (строки приходят новыми первыми).
  const tie = rankSimilar({ baseTitle: 'накладная', bySignature: [], byModule: [row('new', 'накладная'), row('old', 'Накладная')], title: (r) => r.title, max: 10 });
  expect(ids(tie)).toEqual(['new', 'old']);
});

test('signature matches come before module matches and are not repeated', () => {
  const bySignature = [row('s1', 'совсем другая тема'), row('s2', 'накладная')];
  const byModule = [row('m1', 'накладная проводится'), row('s2', 'накладная'), row('m2', 'накладная')];
  const ranked = rankSimilar({ baseTitle: 'накладная проводится', bySignature, byModule, title: (r) => r.title, max: 10 });
  expect(ids(ranked)).toEqual(['s1', 's2', 'm1', 'm2']);
  expect(ids(rankSimilar({ baseTitle: 'накладная проводится', bySignature, byModule, title: (r) => r.title, max: 3 }))).toEqual(['s1', 's2', 'm1']);
});
