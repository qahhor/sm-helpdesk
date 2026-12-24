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
// Перед слиянием обязателен полный прогон без --changed, --only, --skip и --from. GitHub Actions не используется
// (решение 0575, п. 19): такой прогон чистой рабочей копии ставит отметку на дерево коммита (scripts/full-run/green.mjs),
// хук pre-push (pnpm hooks) не отправляет main без неё.
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { cpus, homedir } from 'node:os';
import { resolve } from 'node:path';
import { proofHash, verifyBuild } from './ops/release-manifest.mjs';
import { changedFiles, selectAffected } from './full-run/affected.mjs';
import { e2eRetry, failedE2eTests, serverStartTimedOut } from './full-run/e2e-retry.mjs';
import { allStepsPassed, canRecordFullRun, cleanState, markGreen } from './full-run/green.mjs';

const root = resolve(import.meta.dirname, '..');

/**
 * @typedef {{ id: string; title: string; commands: string[][]; env?: Record<string, string>; before?: () => Promise<string | null>; group?: string; skip?: string; retry?: (log: string, original: string[][]) => string[][] }} Step
 */

// Порты портала и заглушек браузерных тестов (playwright.config.ts). Playwright вне CI подключается к уже занятому
// порту молча: тесты пошли бы против чужой сборки и чужой базы.
const E2E_PORTS = [3100, 3190, 3191, 3192, 3193, 3195, 3196];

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

/** Поиск секретов идёт программой gitleaks машины: без неё шаг не начинается и называет, как её поставить. */
async function gitleaksInstalled() {
  try {
    execFileSync('gitleaks', ['version'], { stdio: 'ignore' });
    return null;
  } catch {
    throw new Error('программы gitleaks нет: поставьте её (Windows: winget install Gitleaks.Gitleaks, Linux: пакет gitleaks) и повторите с --from secrets');
  }
}

/** Папка браузеров Playwright по умолчанию для системы, если PLAYWRIGHT_BROWSERS_PATH не задан. */
function browsersDir() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) return process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (process.platform === 'win32') return resolve(process.env.LOCALAPPDATA ?? homedir(), 'ms-playwright');
  if (process.platform === 'darwin') return resolve(homedir(), 'Library', 'Caches', 'ms-playwright');
  return resolve(homedir(), '.cache', 'ms-playwright');
}

/** Проекты webkit и iphone идут на WebKit: без браузера шаг не начинается. */
async function webkitInstalled() {
  await e2ePortsFree();
  const dir = browsersDir();
  if (existsSync(dir) && readdirSync(dir).some((name) => name.startsWith('webkit-'))) return null;
  throw new Error('браузера WebKit нет: pnpm exec playwright install webkit (решение 0060), затем повторите с --from webkit');
}

/** @type {Step[]} */
const FULL_STEPS = [
  { id: 'install', title: 'Пакеты по lock-файлу', commands: [['pnpm', 'install', '--frozen-lockfile']] },
  // Статические проверки независимы и идут одновременно: это pnpm check, разложенный на части, и проверка зависимостей
  // и секретов (прежнее задание security в CI; решение 0575, п. 19).
  { id: 'typecheck', title: 'Типы', commands: [['pnpm', 'typecheck']], group: 'static' },
  { id: 'eslint', title: 'Линтер', commands: [['pnpm', 'lint']], group: 'static' },
  { id: 'rules', title: 'Правила ТЗ, переводы', commands: [['node', 'scripts/checks/run-all.mjs']], group: 'static' },
  { id: 'audit', title: 'Уязвимые пакеты', commands: [['pnpm', 'audit', '--audit-level', 'high']], group: 'static' },
  // Вся история коммитов; ложные срабатывания по одному в .gitleaksignore.
  { id: 'secrets', title: 'Секреты в истории git', commands: [['gitleaks', 'git', '--redact', '--no-banner', '.']], group: 'static', before: gitleaksInstalled },
  { id: 'unit', title: 'Модульные тесты', commands: [['pnpm', 'test', '--allowOnly=false']] },
  { id: 'integration', title: 'Тесты с базой', commands: [['pnpm', 'test:integration', '--allowOnly=false']] },
  // Одна сборка на браузерные тесты, бюджет и Lighthouse. Забытый test.only роняет шаг, а не сужает набор.
  { id: 'build', title: 'Сборка', commands: [['pnpm', 'build']] },
  { id: 'e2e', title: 'Браузерные тесты', commands: [['pnpm', 'test:e2e', '--forbid-only']], before: e2ePortsFree, retry: e2eRetry },
  // Виджет в стороннем iframe и Safari на iPhone (проекты webkit и iphone): в CI они шли сами, здесь включаются PW_WEBKIT.
  { id: 'webkit', title: 'Браузерные тесты на WebKit', commands: [['pnpm', 'test:e2e', '--forbid-only', '--project=webkit', '--project=iphone']], env: { PW_WEBKIT: '1' }, before: webkitInstalled },
  // База разработки готовится тем же сценарием, затем бюджет страницы входа.
  { id: 'budget', title: 'Бюджет скриптов', commands: [['node', 'scripts/dev-up.mjs', '--prepare'], ['pnpm', 'budget']] },
  // Образ портала собирается и запускается так же, как на серверах (прежнее задание image в CI).
  { id: 'image', title: 'Образ портала', commands: [['node', 'scripts/checks/image-smoke.mjs']] },
  { id: 'eval-ai', title: 'Проверочный набор AI', commands: [['pnpm', 'eval:ai', '--allowOnly=false']] },
  { id: 'eval-kb', title: 'Проверочный набор ответов справки', commands: [['pnpm', 'eval:kb', '--allowOnly=false']] },
  { id: 'lighthouse', title: 'Lighthouse после входа', commands: [['pnpm', 'lighthouse']], before: quietMachine, env: process.platform === 'win32' ? { pnpm_config_shell_emulator: 'true' } : {} },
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
    code = await run(/** @type {string} */ (command), args, log, step.env);
    if (code !== 0) break;
  }
  if (code !== 0 && step.retry) {
    await new Promise((done) => log.write('', done));
    const firstRun = readFileSync(logFile, 'utf8');
    const failedTests = failedE2eTests(firstRun);
    const restart = serverStartTimedOut(firstRun);
    log.write(restart ? '\n# Сервер не запустился в срок. Повтор исходной команды.\n' : `\n# Повтор по одному воркеру: упало ${failedTests.length}\n`);
    try {
      // После остановки сервера порты мог занять соседний прогон.
      if (step.before) await step.before();
      for (const [command, ...args] of step.retry(firstRun, step.commands)) {
        log.write(`$ ${[command, ...args].join(' ')}\n`);
        code = await run(/** @type {string} */ (command), args, log, step.env);
        if (code !== 0) break;
      }
    } catch (error) {
      code = 1;
      log.write(`${error instanceof Error ? error.message : String(error)}\n`);
    }
    if (code === 0) note = restart ? 'сервер запустился со второй попытки' : `прошли повтором по одному: ${failedTests.length}, список в журнале`;
  }
  await new Promise((done) => log.end(done));
  return { code, ms: Date.now() - started, note };
}

/**
 * @param {string} command @param {string[]} args @param {import('node:fs').WriteStream} log
 * @param {Record<string, string>} [env] переменные шага поверх общих
 * @returns {Promise<number>}
 */
function run(command, args, log, env) {
  return new Promise((done) => {
    // На Windows pnpm это pnpm.cmd: без оболочки spawn его не находит (ENOENT, план AU2). Аргументы шагов задаёт
    // этот сценарий, а не ввод пользователя.
    const viaShell = process.platform === 'win32' && command === 'pnpm';
    const child = spawn(command, args, { cwd: root, env: { ...stepEnv, ...env }, stdio: ['ignore', 'pipe', 'pipe'], shell: viaShell });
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
  const partial = Boolean(options.changed || options.only || options.from || options.skip.length > 0);
  if (!partial) {
    steps = steps.map(step => step.id === 'integration'
      ? { ...step, env: { ...step.env, HUB_REQUIRE_TYPESENSE: '1' } }
      : step);
  }
  if (options.list) {
    for (const step of steps) {
      const required = step.env?.HUB_REQUIRE_TYPESENSE === '1' ? 'HUB_REQUIRE_TYPESENSE=1 ' : '';
      const commands = step.commands.map(command => command.join(' ')).join(' && ');
      console.log(`${step.id.padEnd(12)} ${step.title}: ${step.skip ? `пропуск, ${step.skip}` : required + commands}`);
    }
    return 0;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = resolve(root, '.full-run', stamp);
  const bundleDir = resolve(dir, 'release');
  mkdirSync(dir, { recursive: true });
  let head = '';
  try {
    head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    // вне репозитория git итог идёт без номера коммита
  }
  console.log(`Прогон ${partial ? 'частичный' : 'полный'}${head ? `, коммит ${head}` : ''}. Журналы: ${dir}`);
  // Ворота слияния (решение 0575, п. 19): отметку получает только полный прогон чистой рабочей копии.
  /** @type {{ clean: boolean; tree: string } | null} */
  let gate = null;
  if (!partial) {
    try {
      gate = cleanState(root);
    } catch {
      // вне репозитория git отметки нет
    }
    if (gate && !gate.clean) console.log('Рабочая копия не чистая: отметку зелёного прогона этот прогон не поставит.');
  }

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
        const current = step.id === 'image' ? { ...step, env: { ...step.env, HUB_RELEASE_DIR: bundleDir } } : step;
        const { code, ms, note } = await runStep(current, log);
        console.log(`${code === 0 ? 'готово ' : 'УПАЛ   '} ${step.id.padEnd(12)} ${clock(ms).padStart(13)}${note ? `  (${note})` : ''}`);
        return { step, status: /** @type {'ok' | 'failed'} */ (code === 0 ? 'ok' : 'failed'), ms, code, log, note };
      }),
    );
    for (const outcome of outcomes) {
      results.push({ id: outcome.step.id, title: outcome.step.title, status: outcome.status, ms: outcome.ms, code: outcome.code, log: outcome.log, note: outcome.note });
      if (outcome.status === 'failed') failed = true;
    }
  }
  const required = FULL_STEPS.map(step => step.id);
  const incomplete = !partial && !allStepsPassed(required, results);
  if (incomplete) failed = true;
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
  if (incomplete) lines.push('', 'Обязательные шаги не пройдены полностью, отметки нет.');
  if (partial) lines.push('', 'Прогон частичный, отметки зелёного прогона нет. Перед слиянием обязателен полный: pnpm full');
  else if (!failed && gate?.clean) {
    // Шаги не должны были ничего поменять: проверено то дерево, на которое ставится отметка.
    const after = cleanState(root);
    if (canRecordFullRun(gate, after, partial, required, results)) {
      const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
      const migration = readdirSync(resolve(root, 'drizzle')).filter((name) => name.endsWith('.sql')).sort().at(-1);
      const sha256 = proofHash(bundleDir);
      await verifyBuild(bundleDir, { commit, tree: gate.tree, migration, sha256 });
      markGreen(root, gate.tree, { head, totalMs, steps: results.map((r) => r.id), bundle: { commit, stamp, sha256 } });
      lines.push('', `Отметка зелёного прогона поставлена на дерево ${gate.tree.slice(0, 12)}: коммит с этим деревом можно отправить в main.`);
    } else lines.push('', 'За время прогона рабочая копия изменилась: отметка зелёного прогона не поставлена.');
  } else if (!failed) lines.push('', 'Рабочая копия была не чистой: отметка зелёного прогона не поставлена.');
  const text = lines.join('\n');
  writeFileSync(resolve(dir, 'summary.md'), `${text}\n`);
  writeFileSync(resolve(dir, 'summary.json'), `${JSON.stringify({ head, tree: gate?.tree, clean: gate?.clean, partial, totalMs, failed, results }, null, 2)}\n`);
  console.log(`\n${text}`);
  return failed ? 1 : 0;
}

try {
  process.exit(await main());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
}
