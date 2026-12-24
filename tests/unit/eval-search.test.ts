import { readFileSync } from 'node:fs';
import { teiRevision, verifyCorpus, verifyVectors } from '../eval/vectors';
import { expect, test } from 'vitest';
import { assertEvalCoverage, type EvalCase, type EvalQuery, EVAL_LOCALES, formatReport, parseEvalSet, scoreEval, teiModel } from '../eval/score';

// Подсчёт проверочного набора поиска (ТЗ 15.4; план M5, задача 11): доля правильного решения в первых трёх по языку,
// доля ложных показов среди запросов без решения, пороги 80% (ru), 65% (uz), 10% ложных. Разбор файлов набора.

const q = (id: string, locale: EvalQuery['locale'], expected: string | null): EvalQuery => ({ id, locale, query: 'запрос клиента', expected });
const c = (query: EvalQuery, shown: string[]): EvalCase => ({ query, shown });

test('после индексации сверяется весь корпус, включая ранее записанные векторы', () => {
  const vector = [1, ...Array(1023).fill(0)];
  const first = { id: '1', text: 'один', vector };
  const last = { id: '2', text: 'два', vector };
  const expected = new Map([[first.id, first], [last.id, last]]);
  expect(() => verifyCorpus(expected, [last, first])).not.toThrow();
  for (const rows of [[last], [last, last], [{ ...first, id: '3' }, last], [{ ...first, vector: null }, last],
    [{ ...first, vector: vector.map(n => -n) }, last]])
    expect(() => verifyCorpus(expected, rows)).toThrow();
});

test('доли по языкам и ложные показы на наборе с известным ответом', () => {
  const cases: EvalCase[] = [
    // Русский: 4 из 5 в первых трёх (80%, ровно порог).
    ...[1, 2, 3, 4].map((i) => c(q(`ru-${i}`, 'ru', 'a'), ['x', 'a'])),
    c(q('ru-5', 'ru', 'a'), ['x', 'y', 'z']),
    // Узбекский: 1 из 2 (50%, ниже 65%).
    c(q('uz-1', 'uz', 'b'), ['b']),
    c(q('uz-2', 'uz', 'b'), []),
    // Английский без порога: 1 из 1.
    c(q('en-1', 'en', 'c'), ['c']),
    // Без решения: 1 показ из 10 (10%, ровно порог).
    ...Array.from({ length: 9 }, (_, i) => c(q(`none-${i}`, 'ru', null), [])),
    c(q('none-9', 'uz', null), ['a']),
  ];
  const report = scoreEval(cases);
  expect(report.locales).toEqual([
    { locale: 'ru', total: 5, hits: 4, rate: 0.8, threshold: 0.8, passed: true },
    { locale: 'uz', total: 2, hits: 1, rate: 0.5, threshold: 0.65, passed: false },
    { locale: 'en', total: 1, hits: 1, rate: 1, threshold: null, passed: null },
  ]);
  expect(report.falseShow).toEqual({ total: 10, shown: 1, rate: 0.1, threshold: 0.1, passed: true });
  expect(report.misses).toEqual([
    { id: 'ru-5', expected: 'a', shown: ['x', 'y', 'z'] },
    { id: 'uz-2', expected: 'b', shown: [] },
  ]);
  expect(report.falseShows).toEqual([{ id: 'none-9', shown: ['a'] }]);
  expect(report.passed).toBe(false);
  const text = formatReport(report, { embedder: 'stub', solutions: 3, queries: cases.length }).join('\n');
  expect(text).toContain('ru: 4 из 5, 80.0%, порог 80% (порог пройден)');
  expect(text).toContain('uz: 1 из 2, 50.0%, порог 65% (НИЖЕ ПОРОГА)');
  expect(text).toContain('en: 1 из 1, 100.0%, порога нет');
  expect(text).toContain('Ложные показы: 1 из 10, 10.0%, порог не выше 10% (порог пройден)');
  expect(text).toContain('ru-5: ждали a, показано x, y, z (чужое)');
  expect(text).toContain('Итог: пороги 15.4 не пройдены.');
  const summary = formatReport(report, { embedder: 'tei', solutions: 3, queries: cases.length, aggregateOnly: true }).join('\n');
  expect(summary).toContain('Промахов: 2.');
  expect(summary).toContain('uz: промахов 1 из 2, пустых ответов 1 из 3, из них при наличии решения 1, ложных показов 1 из 1');
  expect(scoreEval([]).passed).toBe(false);
  expect(summary).not.toMatch(/ru-5|none-9|uz-2/);
});

test('правильное решение четвёртым не считается; язык без запросов не проваливает набор', () => {
  const report = scoreEval([c(q('ru-1', 'ru', 'a'), ['x', 'y', 'z', 'a']), c(q('none', 'ru', null), [])]);
  expect(report.locales[0]).toMatchObject({ hits: 0, rate: 0, passed: false });
  expect(report.locales[1]).toMatchObject({ total: 0, rate: null, passed: null });
  expect(scoreEval([c(q('ru-1', 'ru', 'a'), ['a'])]).passed).toBe(true);
});

test('разбор набора: схема, повторы и ссылки на несуществующее решение отклоняются; файлы каталога проходят', () => {
  const sol = JSON.stringify([{ ref: 'a', locale: 'ru', title: 'Т', what: 'Ч', steps: ['Ш'] }]);
  expect(parseEvalSet(sol, JSON.stringify([{ id: 'q1', locale: 'ru', query: 'запрос', expected: 'a' }])).queries).toHaveLength(1);
  expect(() => parseEvalSet(sol, JSON.stringify([{ id: 'q1', locale: 'ru', query: 'запрос', expected: 'b' }]))).toThrow('решения b нет');
  expect(() => parseEvalSet(sol, JSON.stringify([q('q1', 'ru', null), q('q1', 'ru', null)]))).toThrow('q1 повторяется');
  expect(() => parseEvalSet(JSON.stringify([{ ref: 'a', locale: 'kk', title: 'Т', what: 'Ч', steps: ['Ш'] }]), '[]')).toThrow();
  const set = parseEvalSet(readFileSync('tests/eval/search/solutions.json', 'utf8'), readFileSync('tests/eval/search/queries.json', 'utf8'));
  expect(set.queries.length).toBeGreaterThanOrEqual(6);
  expect(set.queries.length).toBeLessThanOrEqual(15);
  for (const locale of ['ru', 'uz', 'en']) expect(set.queries.some((x) => x.locale === locale && x.expected === null), locale).toBe(true);
});

test('приёмка требует ровно 30 запросов на каждом языке и оба исхода, быстрая проверка принимает 13', () => {
  const solutions = readFileSync('tests/eval/search/solutions.json', 'utf8');
  const queries = readFileSync('tests/eval/search/queries.json', 'utf8');
  const sample = parseEvalSet(solutions, queries);
  expect(sample.queries).toHaveLength(13);
  expect(() => parseEvalSet(solutions, queries, { strict: true })).toThrow(/30/);
  const parse = (rows: EvalQuery[]) => parseEvalSet(solutions, JSON.stringify(rows), { strict: true });
  const ref = sample.solutions[0]!.ref;
  // Только проверка границ схемы, без измерения поиска.
  const rows = EVAL_LOCALES.flatMap(locale => Array.from({ length: 30 }, (_, i) => q(locale + i, locale, i ? ref : null)));
  expect(parse(rows).queries).toHaveLength(90);
  expect(() => parse(rows.slice(0, -1))).toThrow(/en.*30/);
  expect(() => parse([...rows, q('extra', 'uz', null)])).toThrow(/uz.*30/);
  for (const expected of [ref, null]) {
    expect(() => parse(rows.map(row => row.locale === 'uz' ? { ...row, expected } : row))).toThrow(/uz.*без решения/);
  }
  expect(() => parse([...rows.slice(1), rows[1]!])).toThrow(/повторяется/);
  expect(() => parse([...rows.slice(1), q('extra', 'ru', 'absent')])).toThrow(/решения absent нет/);
});

test('приёмка не проходит без второго режима, BGE-M3 или при отступлении на SQL и слова', () => {
  const sql = { provider: 'postgres', embedder: 'tei', model: 'BAAI/bge-m3', eligible: 89, hybrid: 89, indexed: 0,
    proof: { revision: 'a'.repeat(40), parts: 3, documentCalls: 2, queryCalls: 89 } } as const;
  const index = { ...sql, provider: 'typesense', indexed: 89 } as const;
  expect(() => assertEvalCoverage([sql, index])).not.toThrow();
  expect(() => assertEvalCoverage([sql, { ...index, proof: undefined }])).toThrow();
  for (const change of [{ revision: 'b'.repeat(40) }, { parts: 0 }, { parts: 4 }, { documentCalls: 0 }, { queryCalls: 88 }])
    expect(() => assertEvalCoverage([sql, { ...index, proof: { ...index.proof, ...change } }])).toThrow();
  expect(() => assertEvalCoverage([sql])).toThrow(/Typesense/);
  expect(() => assertEvalCoverage([index, index])).toThrow(/PostgreSQL/);
  expect(() => assertEvalCoverage([sql, { ...index, embedder: 'stub' }])).toThrow(/TEI/);
  expect(() => assertEvalCoverage([sql, { ...index, model: 'another-model' }])).toThrow(/BGE-M3/);
  expect(() => assertEvalCoverage([{ ...sql, hybrid: 88 }, index])).toThrow(/вектор/);
  expect(() => assertEvalCoverage([sql, { ...index, indexed: 88 }])).toThrow(/Typesense/);
  expect(() => assertEvalCoverage([{ ...sql, eligible: 0, hybrid: 0 }, index])).toThrow();
});

test('версия весов берётся из model_sha или пути снимка, противоречие блокирует приёмку', () => {
  const model_sha = 'c'.repeat(40);
  const model_id = '/data/models--BAAI--bge-m3/snapshots/' + model_sha;
  expect(teiRevision({ model_id: 'BAAI/bge-m3', model_sha })).toBe(model_sha);
  expect(teiRevision({ model_id, model_sha: null })).toBe(model_sha);
  expect(() => teiRevision({ model_id: 'BAAI/bge-m3' })).toThrow();
  expect(() => teiRevision({ model_id, model_sha: 'd'.repeat(40) })).toThrow();
});

test('все тексты и векторы TEI сверяются с фактическими входами поиска и сохранёнными частями', () => {
  const vector = [1, ...Array(1023).fill(0)];
  const expected = [{ text: 'текст', vector }];
  expect(() => verifyVectors(expected, [{ text: 'текст', vector: [...vector] }])).not.toThrow();
  expect(() => verifyVectors([], [])).toThrow();
  expect(() => verifyVectors(expected, [])).toThrow();
  expect(() => verifyVectors(expected, [{ text: 'другой', vector }])).toThrow();
  for (const invalid of [null, vector.slice(1), vector.map(() => 0), [-1, ...vector.slice(1)], [NaN, ...vector.slice(1)]])
    expect(() => verifyVectors(expected, [{ text: 'текст', vector: invalid }])).toThrow();
});

test('TEI подтверждает модель по идентификатору из настроек запуска или пути к снимку весов', () => {
  expect(teiModel({ model_id: 'BAAI/bge-m3' })).toBe('BAAI/bge-m3');
  expect(teiModel({ model_id: '/data/models--BAAI--bge-m3/snapshots/' + 'a'.repeat(40) })).toBe('BAAI/bge-m3');
  for (const info of [null, {}, { model_id: 'BAAI/bge-m3-test' }, { model_id: 'some/bge-m3' }])
    expect(() => teiModel(info)).toThrow(/BGE-M3/);
});
