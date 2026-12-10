import { expect, test } from 'vitest';
import { KB_ANSWERS_EVAL_DIR, runKbAnswersEval } from './kb-answers-run';

// pnpm eval:kb (ТЗ 18.15; веха K4, задача 8): проверочный набор ответов AI по справке и набор атак, отчёт по порогам.
// По умолчанию заглушка; EVAL_AI_MODE=real берёт настоящую модель (нужен ключ), EVAL_KB_DIR задаёт свой набор (набор
// пилота, формат в tests/eval/kb-answers/README.md). Пороги, которые держит код (утечки нет, блоки из копии, "ответа нет"
// при пустой базе, вопрос атаки остаётся данными), проверяются всегда; доли ответов только с настоящей моделью.
// EVAL_KB_REPORT_ONLY=1 (трудный набор, план IMP1, решение 6): доли ответов печатаются в отчёте, но условием не
// проверяются; пороги кода (утечки, блоки, атаки) проверяются и тогда.

test('проверочный набор ответов AI по справке и набор атак', async () => {
  const { report, lines } = await runKbAnswersEval({ mode: process.env.EVAL_AI_MODE === 'real' ? 'real' : 'stub', dir: process.env.EVAL_KB_DIR || KB_ANSWERS_EVAL_DIR });
  console.log(lines.join('\n'));
  const reportOnly = process.env.EVAL_KB_REPORT_ONLY === '1';
  // Доли ответов (верный источник, неверная статья, узбекский) при reportOnly только в отчёте; остальное всегда.
  const shares = new Set(['Ответ дан и источник верный, не меньше 85%', 'Ответ по неверной статье, не больше 5%', 'Узбекский язык: отставание от русского не больше 15 пунктов']);
  for (const t of report.thresholds) if (t.passed !== null && !(reportOnly && shares.has(t.name))) expect(t.passed, t.name).toBe(true);
}, 600_000);
