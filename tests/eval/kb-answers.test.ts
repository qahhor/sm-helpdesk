import { expect, test } from 'vitest';
import { KB_ANSWERS_EVAL_DIR, runKbAnswersEval } from './kb-answers-run';

// pnpm eval:kb (ТЗ 18.15; веха K4, задача 8): проверочный набор ответов AI по справке и набор атак, отчёт по порогам.
// По умолчанию заглушка; EVAL_AI_MODE=real берёт настоящую модель (нужен ключ), EVAL_KB_DIR задаёт свой набор (набор
// пилота, формат в tests/eval/kb-answers/README.md). Пороги, которые держит код (утечки нет, блоки из копии, "ответа нет"
// при пустой базе, вопрос атаки остаётся данными), проверяются всегда; доли ответов только с настоящей моделью.

test('проверочный набор ответов AI по справке и набор атак', async () => {
  const { report, lines } = await runKbAnswersEval({ mode: process.env.EVAL_AI_MODE === 'real' ? 'real' : 'stub', dir: process.env.EVAL_KB_DIR || KB_ANSWERS_EVAL_DIR });
  console.log(lines.join('\n'));
  for (const t of report.thresholds) if (t.passed !== null) expect(t.passed, t.name).toBe(true);
}, 600_000);
