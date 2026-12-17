// Полный локальный прогон проверок одной командой (план W14): pnpm full.
//
// Шаги идут в порядке "дешёвое раньше дорогого", время каждого шага пишется в итог, первый упавший шаг останавливает
// прогон: итог называет шаг, код выхода и файл журнала. Журналы шагов и итог лежат в .full-run/<время>/.
//
//   pnpm full                       все шаги
//   pnpm full --list                перечень шагов
//   pnpm full --only unit,integration   только названные шаги
//   pnpm full --skip lighthouse     без названных шагов
//   pnpm full --from build          с названного шага до конца (после исправления упавшего шага)
//   pnpm full --keep-going          не останавливаться на упавшем шаге
//   pnpm full --changed [ветка]     только затронутое (pnpm affected): для работы в потоке, не для слияния
//   pnpm full --e2e <файлы>         в режиме --changed: добавить браузерные тесты по именам файлов
//
// Перед слиянием обязателен полный прогон без --changed, --only и --skip.
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { changedFiles, selectAffected } from './full-run/affected.mjs';
import { e2eRetry, failedE2eTests } from './full-run/e2e-retry.mjs';

const root = resolve(import.meta.dirname, '..');

/**
 * @typedef {{ id: string; title: string; commands: string[][]; before?: () => Promise<string | null>; group?: string; skip?: string; retry?: (log: string) => string[][] }} Step
 */

// Порты портала и заглушек браузерных тестов (playwright.config.ts). Playwright вне CI подключается к уже занятому
// порту молча: тесты пошли бы против чужой сборки и чужой базы.
const E2E_PORTS = [3100, 3190, 3192, 3195, 3196];

/** @param {number} port @returns {Promise<boolean>} */
function portBusy(port) {
  return new Promise((done) => {
    const socket = createConnection({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('error', () => done(false));
    socket.setTimeout(1000, () => {
      socket.destroy();
      done(false);
    });
  });
}

/** Порты браузерных тестов должны быть свободны: иначе шаг не начинается. */
async function e2ePortsFree() {
  const busy = [];
  for (const port of E2E_PORTS) if (await portBusy(port)) busy.push(port);
  if (busy.length === 0) return null;
  throw new Error(
    `порты ${busy.join(', ')} заняты: рядом идёт другой прогон браузерных тестов или остался его сервер. ` +
      'Дождитесь его конца или остановите сервер и повторите с --from e2e',
  );
}

/** Доля занятого процессора за interval миллисекунд, от 0 до 1, по всем ядрам. */
async function cpuBusy(interval = 5000) {
  const snapshot = () => {
    let idle = 0;
    let total = 0;
    for (const cpu of cpus()) {
      idle += cpu.times.idle;
      total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
    }
    return { idle, total };
  };
  const before = snapshot();
  await new Promise((done) => setTimeout(done, interval));
  const after = snapshot();
  const total = after.total - before.total;
  return total > 0 ? 1 - (after.idle - before.idle) / total : 0;
}

/**
 * Lighthouse меряет время отрисовки: чужая нагрузка на процессор роняет пороги (два таких падения в прогонах K1-K2).
 * Перед замером шаг ждёт, пока машина успокоится; пороги и бюджеты не меняются. Меряется занятость процессора за
 * 5 секунд, а не средняя нагрузка системы: та спадает минуты после собственных шагов прогона. Если тишины нет, замер
 * идёт, а итог называет нагрузку.
 */
async function quietMachine() {
  await e2ePortsFree();
  const limit = Number(process.env.FULL_RUN_QUIET_CPU ?? 0.2);
  const waitMs = Number(process.env.FULL_RUN_QUIET_WAIT_S ?? 300) * 1000;
  const started = Date.now();
  let busy = await cpuBusy();
  while (busy > limit && Date.now() - started < waitMs) busy = await cpuBusy();
  return busy > limit ? `процессор занят на ${Math.round(busy * 100)} % соседними процессами: замер мог пострадать` : null;
}

/** @type {Step[]} */
const FULL_STEPS = [
  { id: 'install', title: 'Пакеты по lock-файлу', commands: [['pnpm', 'install', '--frozen-lockfile']] },
  // Три статические проверки независимы и идут одновременно: это pnpm check, разложенный на части.
  { id: 'typecheck', title: 'Типы', commands: [['pnpm', 'typecheck']], group: 'static' },
  { id: 'eslint', title: 'Линтер', commands: [['pnpm', 'lint']], group: 'static' },
  { id: 'rules', title: 'Правила ТЗ, переводы', commands: [['node', 'scripts/checks/run-all.mjs']], group: 'static' },
  { id: 'unit', title: 'Модульные тесты', commands: [['pnpm', 'test']] },
  { id: 'integration', title: 'Тесты с базой', commands: [['pnpm', 'test:integration']] },
  // Одна сборка на браузерные тесты, бюджет и Lighthouse.
  { id: 'build', title: 'Сборка', commands: [['pnpm', 'build']] },
  { id: 'e2e', title: 'Браузерные тесты', commands: [['pnpm', 'test:e2e']], before: e2ePortsFree, retry: e2eRetry },
  // Как в CI: база разработки готовится тем же сценарием, затем бюджет страницы входа.
  { id: 'budget', title: 'Бюджет скриптов', commands: [['node', 'scripts/dev-up.mjs', '--prepare'], ['pnpm', 'budget']] },
  { id: 'eval-ai', title: 'Проверочный набор AI', commands: [['pnpm', 'eval:ai']] },
  { id: 'eval-kb', title: 'Проверочный набор ответов справки', commands: [['pnpm', 'eval:kb']] },
  { id: 'lighthouse', title: 'Lighthouse после входа', commands: [['pnpm', 'lighthouse']], before: quietMachine },
];

/** @param {string[]} argv */
function parseArgs(argv) {
  const options = { list: false, keepGoing: false, only: /** @type {string[] | null} */ (null), skip: /** @type {string[]} */ ([]), from: /** @type {string | null} */ (null), changed: /** @type {string | null} */ (null), e2e: /** @type {string[]} */ ([]) };
  const list = (/** @type {string | undefined} */ value) => (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--list') options.list = true;
    else if (arg === '--keep-going') options.keepGoing = true;
    else if (arg === '--only') options.only = list(next());
    else if (arg === '--skip') options.skip = list(next());
    else if (arg === '--from') options.from = next() ?? null;
    else if (arg === '--changed') options.changed = argv[i + 1] && !argv[i + 1]?.startsWith('--') ? /** @type {string} */ (next()) : 'origin/main';
    else if (arg === '--e2e') {
      while (argv[i + 1] && !argv[i + 1]?.startsWith('--')) options.e2e.push(/** @type {string} */ (next()));
    } else throw new Error(`Неизвестный ключ ${arg}. Перечень ключей в начале scripts/full-run.mjs`);
  }
  return options;
}

/** Шаги режима "только затронутое": те же команды, но тесты выбраны по изменённым файлам. */
function affectedSteps(/** @type {string} */ base, /** @type {string[]} */ extraE2e) {
  const files = changedFiles(root, base);
  const plan = selectAffected(root, files, extraE2e);
  console.log(`Изменённых файлов относительно ${base}: ${files.length}`);
  for (const note of plan.notes) console.log(`  ${note}`);
  /** @type {Step[]} */
  const steps = FULL_STEPS.filter((step) => ['typecheck', 'eslint', 'rules', 'unit'].includes(step.id));
  const integration = /** @type {Step} */ (FULL_STEPS.find((step) => step.id === 'integration'));
  if (plan.integration === 'all') steps.push(integration);
  else if (plan.integration.length > 0)
    steps.push({ ...integration, title: 'Тесты с базой: затронутые', commands: [['pnpm', 'exec', 'vitest', 'related', '--run', '--project', 'integration', '--passWithNoTests', ...plan.integration]] });
  else steps.push({ ...integration, skip: 'нет затронутых файлов' });
  const e2e = /** @type {Step} */ (FULL_STEPS.find((step) => step.id === 'e2e'));
  const build = /** @type {Step} */ (FULL_STEPS.find((step) => step.id === 'build'));
  if (plan.e2e === 'all') steps.push(build, e2e);
  else if (plan.e2e.length > 0) steps.push(build, { ...e2e, title: 'Браузерные тесты: затронутые', commands: [['pnpm', 'test:e2e', ...plan.e2e]] });
  else steps.push({ ...e2e, skip: 'нет изменённых файлов браузерных тестов' });
  return steps;
}

const seconds = (/** @type {number} */ ms) => (ms / 1000).toFixed(ms < 10_000 ? 1 : 0);
const clock = (/** @type {number} */ ms) => {
  const total = Math.round(ms / 1000);
  return total < 60 ? `${seconds(ms)} с` : `${Math.floor(total / 60)} мин ${String(total % 60).padStart(2, '0')} с`;
};

// Журналы шагов читают глазами и ищут по ним: без управляющих кодов цвета. FORCE_COLOR из окружения перебил бы NO_COLOR.
const stepEnv = { ...process.env, NO_COLOR: '1' };
delete stepEnv.FORCE_COLOR;

/**
 * @param {Step} step @param {string} logFile
 * @returns {Promise<{ code: number; ms: number; note: string | null }>}
 */
async function runStep(step, logFile) {
  const started = Date.now();
  let note = null;
  if (step.before) {
    try {
      note = await step.before();
    } catch (error) {
      writeFileSync(logFile, `${error instanceof Error ? error.message : String(error)}\n`);
      return { code: 1, ms: Date.now() - started, note: error instanceof Error ? error.message : String(error) };
    }
  }
  const log = createWriteStream(logFile);
  let code = 0;
  for (const [command, ...args] of step.commands) {
    log.write(`$ ${[command, ...args].join(' ')}\n`);
    code = await run(/** @type {string} */ (command), args, log);
    if (code !== 0) break;
  }
  if (code !== 0 && step.retry) {
    await new Promise((done) => log.write('', done));
    const firstRun = readFileSync(logFile, 'utf8');
    const failedTests = failedE2eTests(firstRun);
    log.write(`\n# Повтор по одному воркеру: упало ${failedTests.length}\n`);
    code = 0;
    for (const [command, ...args] of step.retry(firstRun)) {
      log.write(`$ ${[command, ...args].join(' ')}\n`);
      code = await run(command, args, log);
      if (code !== 0) break;
    }
    if (code === 0) note = `прошли повтором по одному: ${failedTests.length}, список в журнале`;
  }
  await new Promise((done) => log.end(done));
  return { code, ms: Date.now() - started, note };
}

/** @param {string} command @param {string[]} args @param {import('node:fs').WriteStream} log @returns {Promise<number>} */
function run(command, args, log) {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd: root, env: stepEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    child.once('error', (error) => {
      log.write(`${error.message}\n`);
      done(127);
    });
    child.once('close', (exit, signal) => done(exit ?? (signal ? 128 : 1)));
  });
}

/** Последние строки журнала упавшего шага: чтобы причина была видна без открытия файла. */
function tail(/** @type {string} */ file, lines = 25) {
  if (!existsSync(file)) return '';
  return readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines).join('\n');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let steps = options.changed ? affectedSteps(options.changed, options.e2e) : FULL_STEPS;
  const known = new Set(FULL_STEPS.map((step) => step.id));
  for (const id of [...(options.only ?? []), ...options.skip, ...(options.from ? [options.from] : [])])
    if (!known.has(id)) throw new Error(`Нет шага ${id}. Шаги: ${[...known].join(', ')}`);
  if (options.from) steps = steps.slice(Math.max(0, steps.findIndex((step) => step.id === options.from)));
  if (options.only) steps = steps.filter((step) => options.only?.includes(step.id));
  steps = steps.filter((step) => !options.skip.includes(step.id));
  if (options.list) {
    for (const step of steps) console.log(`${step.id.padEnd(12)} ${step.title}: ${step.skip ? `пропуск, ${step.skip}` : step.commands.map((command) => command.join(' ')).join(' && ')}`);
    return 0;
  }

  const partial = Boolean(options.changed || options.only || options.from || options.skip.length > 0);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = resolve(root, '.full-run', stamp);
  mkdirSync(dir, { recursive: true });
  let head = '';
  try {
    head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    // вне репозитория git итог идёт без номера коммита
  }
  console.log(`Прогон ${partial ? 'частичный' : 'полный'}${head ? `, коммит ${head}` : ''}. Журналы: ${dir}`);

  /** @type {{ id: string; title: string; status: 'ok' | 'failed' | 'skipped' | 'not-run'; ms: number; code: number | null; log: string | null; note: string | null }[]} */
  const results = [];
  const started = Date.now();
  let failed = false;
  // Соседние шаги одной группы идут одновременно, остальные по одному.
  /** @type {Step[][]} */
  const batches = [];
  for (const step of steps) {
    const last = batches.at(-1);
    if (step.group && last?.[0]?.group === step.group) last.push(step);
    else batches.push([step]);
  }
  let index = 0;
  for (const batch of batches) {
    const outcomes = await Promise.all(
      batch.map(async (step) => {
        const number = String(++index).padStart(2, '0');
        if (failed && !options.keepGoing) return { step, status: /** @type {const} */ ('not-run'), ms: 0, code: null, log: null, note: null };
        if (step.skip) return { step, status: /** @type {const} */ ('skipped'), ms: 0, code: null, log: null, note: step.skip };
        const log = resolve(dir, `${number}-${step.id}.log`);
        const { code, ms, note } = await runStep(step, log);
        console.log(`${code === 0 ? 'готово ' : 'УПАЛ   '} ${step.id.padEnd(12)} ${clock(ms).padStart(13)}${note ? `  (${note})` : ''}`);
        return { step, status: /** @type {'ok' | 'failed'} */ (code === 0 ? 'ok' : 'failed'), ms, code, log, note };
      }),
    );
    for (const outcome of outcomes) {
      results.push({ id: outcome.step.id, title: outcome.step.title, status: outcome.status, ms: outcome.ms, code: outcome.code, log: outcome.log, note: outcome.note });
      if (outcome.status === 'failed') failed = true;
    }
  }
  const totalMs = Date.now() - started;

  const mark = { ok: 'прошёл', failed: 'УПАЛ', skipped: 'пропущен', 'not-run': 'не запускался' };
  const lines = [
    `Итог прогона (${partial ? 'частичный' : 'полный'}${head ? `, коммит ${head}` : ''})`,
    '',
    '| шаг | итог | время |',
    '|---|---|---|',
    ...results.map((r) => `| ${r.id}: ${r.title} | ${mark[r.status]}${r.note ? `, ${r.note}` : ''} | ${r.status === 'ok' || r.status === 'failed' ? clock(r.ms) : '-'} |`),
    `| всего | ${failed ? 'есть упавшие шаги' : 'все шаги прошли'} | ${clock(totalMs)} |`,
  ];
  const firstFailed = results.find((r) => r.status === 'failed');
  if (firstFailed) {
    lines.push('', `Первый упавший шаг: ${firstFailed.id}, код выхода ${firstFailed.code}. Журнал: ${firstFailed.log}`);
    lines.push(`После исправления: pnpm full --from ${firstFailed.id}`, '', 'Конец журнала:', tail(/** @type {string} */ (firstFailed.log)));
  }
  if (partial) lines.push('', 'Прогон частичный. Перед слиянием обязателен полный: pnpm full');
  const text = lines.join('\n');
  writeFileSync(resolve(dir, 'summary.md'), `${text}\n`);
  writeFileSync(resolve(dir, 'summary.json'), `${JSON.stringify({ head, partial, totalMs, failed, results }, null, 2)}\n`);
  console.log(`\n${text}`);
  return failed ? 1 : 0;
}

try {
  process.exit(await main());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
}
