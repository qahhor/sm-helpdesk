// pnpm check: типы, линтер и правила ТЗ одновременно (решение 0572). Раньше шли по очереди: typegen, tsc, eslint,
// run-all. typegen идёт первым: tsc и eslint читают созданные им типы маршрутов. Вывод каждой части печатается целиком
// после её конца, с временем; код выхода 1, если упала любая часть. Те же части по отдельности: pnpm typecheck,
// pnpm lint, node scripts/checks/run-all.mjs.
import { spawn } from 'node:child_process';

const PARTS = [
  { title: 'Типы', command: 'pnpm', args: ['exec', 'tsc', '--noEmit'] },
  { title: 'Линтер', command: 'pnpm', args: ['lint'] },
  { title: 'Правила ТЗ, переводы', command: 'node', args: ['scripts/checks/run-all.mjs'] },
];

const seconds = (/** @type {number} */ ms) => `${(ms / 1000).toFixed(1)} с`;

/** @param {string} command @param {string[]} args @returns {Promise<{ code: number; output: string; ms: number }>} */
function run(command, args) {
  const started = Date.now();
  return new Promise((done) => {
    // shell: на Windows pnpm это pnpm.cmd.
    const child = spawn(command, args, { shell: process.platform === 'win32', env: process.env });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('close', (code) => done({ code: code ?? 1, output, ms: Date.now() - started }));
  });
}

const started = Date.now();
const typegen = await run('node', ['scripts/next.mjs', 'typegen']);
if (typegen.code !== 0) {
  process.stdout.write(typegen.output);
  console.error(`Типы маршрутов (typegen) не созданы, код ${typegen.code}`);
  process.exit(1);
}
console.log(`Типы маршрутов: ${seconds(typegen.ms)}`);

const results = await Promise.all(
  PARTS.map(async (part) => {
    const result = await run(part.command, part.args);
    // Часть печатается сразу после своего конца, вывод разных частей не перемешивается.
    if (result.output.trim()) process.stdout.write(`\n--- ${part.title} ---\n${result.output.trimEnd()}\n`);
    console.log(`${part.title}: ${result.code === 0 ? 'чисто' : `код ${result.code}`}, ${seconds(result.ms)}`);
    return { ...part, ...result };
  }),
);

const failed = results.filter((result) => result.code !== 0);
console.log(`\npnpm check: ${seconds(Date.now() - started)}, ${failed.length === 0 ? 'все части чисты' : `упали: ${failed.map((part) => part.title).join(', ')}`}`);
process.exit(failed.length === 0 ? 0 : 1);
