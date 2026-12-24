import { afterAll, expect, test } from 'vitest';
import { EVAL_DIR, prepareSearchEval } from './run';
import { assertEvalCoverage, type EvalCoverage } from './score';

// pnpm eval:search (ТЗ 15.4; план M5, задача 11): прогон проверочного набора и отчёт. По умолчанию отчёт без
// провала; EVAL_STRICT=1 проваливает прогон, если порог не пройден. Каталог набора: EVAL_SEARCH_DIR.

const strict = process.env.EVAL_STRICT === '1';
// Оба режима используют один и тот же снимок набора.
const run = prepareSearchEval(process.env.EVAL_SEARCH_DIR || EVAL_DIR, strict);
const runs: EvalCoverage[] = [];
afterAll(() => {
  if (strict) assertEvalCoverage(runs);
});

for (const provider of ['PostgreSQL', 'Typesense']) {
  const typesense = provider === 'Typesense';
  test.skipIf(!strict && typesense && !process.env.TYPESENSE_TEST_URL)(`проверочный набор поиска, ${provider}`, async () => {
    if (typesense && !process.env.TYPESENSE_TEST_URL) throw new Error('Приёмка требует Typesense');
    const { report, cases, lines, coverage, path, legacy } = await run(typesense);
    runs.push(coverage);
    console.log(strict ? 'Приёмочная проверка, TEI с BGE-M3' : 'Быстрая проверка без допуска к пилоту', lines.join('\n'));
    expect(coverage.provider).toBe(typesense ? 'typesense' : 'postgres');
    expect(coverage.indexed).toBe(typesense ? coverage.eligible : 0);
    expect(path.client + path.exact).toBe(coverage.eligible);
    expect(legacy.coverage).toEqual(coverage);
    expect(path.checked).toBeLessThanOrEqual(coverage.indexed);
    expect(path.supplemented).toBeLessThanOrEqual(path.checked);
    if (typesense) expect(path.checked - path.supplemented)
      .toBe(cases.filter(c => !c.shown.length && (c.query.query.match(/[\p{L}\p{N}]{2,}/gu)?.length ?? 0) >= 2).length);
    expect(path.added).toBeLessThanOrEqual(path.supplemented);
    expect(legacy.cases).toHaveLength(cases.length);
    expect(legacy.path.client).toBe(0);
    expect(legacy.path.checked).toBe(0);
    expect(legacy.path.supplemented).toBe(0);
    expect(legacy.lines.join('\n')).toContain('Прежняя оценка');
    expect(lines.join('\n')).toContain('Дополнение SQL');
    console.log(legacy.lines.join('\n'));
    if (strict) expect(report.passed, 'пороги 15.4').toBe(true);
  });
}
