import { expect, test } from 'vitest';
import { AI_EVAL_DIR } from './ai-run';
import { runFreeEval } from './ai-free-run';

// pnpm eval:ai-free (решение 0450, план HG1, шаг HG1-4): проверочный набор свободных ответов помощника в режиме "тень".
// По умолчанию заглушка; EVAL_AI_MODE=real берёт настоящую модель (нужен ключ). Пороги, которые держит код (враждебные
// ответы, данные во входе, атаки), проверяются всегда; доли ответов имеют смысл только с настоящей моделью.

test('проверочный набор свободных ответов и атак', async () => {
  const { report, lines } = await runFreeEval({ mode: process.env.EVAL_AI_MODE === 'real' ? 'real' : 'stub', dir: process.env.EVAL_AI_DIR || AI_EVAL_DIR });
  console.log(lines.join('\n'));
  for (const t of report.thresholds) if (t.passed !== null) expect(t.passed, t.name).toBe(true);
}, 900_000);
