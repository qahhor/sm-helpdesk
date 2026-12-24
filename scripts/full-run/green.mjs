// Отметка зелёного полного прогона (решение 0575, п. 19): ворота слияния в main без GitHub Actions.
//
// Полный прогон pnpm full без --changed, --only, --skip и --from на чистой рабочей копии ставит отметку на дерево
// коммита (git rev-parse HEAD^{tree}). Хук pre-push (scripts/git-hooks/pre-push.mjs) не отправляет main, если для
// дерева отправляемого коммита отметки нет; scripts/ops/release-check.mjs не пускает в выкладку тег без отметки.
// Отметки лежат в общей папке git (git rev-parse --git-common-dir), их видят все рабочие копии (worktree) одного клона.
// В репозиторий они не попадают и с машины не уходят.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const git = (/** @type {string} */ root, /** @type {string[]} */ args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

/** Дерево коммита: одно и то же у коммита, его перемотки и коммита слияния без правок. */
export function treeOf(/** @type {string} */ root, /** @type {string} */ rev) {
  return git(root, ['rev-parse', `${rev}^{tree}`]);
}

function greenDir(/** @type {string} */ root) {
  return resolve(root, git(root, ['rev-parse', '--git-common-dir']), 'full-run-green');
}

/** Есть ли отметка зелёного полного прогона для дерева. */
export function isGreen(/** @type {string} */ root, /** @type {string} */ tree) {
  return /^[0-9a-f]{40,64}$/.test(tree) && existsSync(resolve(greenDir(root), tree));
}

/** Доверенная запись конкретного прогона, включая контрольную сумму описи образа. */
export function readGreen(root, tree) {
  if (!isGreen(root, tree)) throw new Error('Нет отметки полного прогона');
  const record = JSON.parse(readFileSync(resolve(greenDir(root), tree), 'utf8'));
  if (record.tree !== tree || !record.bundle || !/^[0-9a-f]{64}$/.test(record.bundle.sha256)) {
    throw new Error('Нет привязанного образа. Повторите полный прогон');
  }
  return record;
}

/** Поставить отметку; details пишется в файл отметки (коммит, время, итог шагов). */
export function markGreen(/** @type {string} */ root, /** @type {string} */ tree, /** @type {object} */ details) {
  if (!/^[0-9a-f]{40,64}$/.test(tree)) throw new Error(`не дерево git: ${tree}`);
  const dir = greenDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, tree), `${JSON.stringify({ ...details, tree, markedOn: new Date().toISOString() }, null, 2)}\n`);
}

/**
 * Чистая ли рабочая копия: нет правок в отслеживаемых файлах и новых файлов вне .gitignore. Прогон проверяет то, что
 * лежит на диске; отметка ставится на дерево коммита, поэтому они должны совпадать.
 * @returns {{ clean: boolean; tree: string }}
 */
export function cleanState(/** @type {string} */ root) {
  const status = git(root, ['status', '--porcelain', '--untracked-files=normal']);
  return { clean: status === '', tree: treeOf(root, 'HEAD') };
}

/**
 * Даже при нулевом коде команды пропуск или подмена шага не подтверждает дерево.
 * @param {string[]} required
 * @param {{id: string, status: string, code: number | null}[]} results
 */
export function allStepsPassed(required, results) {
  return required.length > 0 && required.length === results.length &&
    required.every((id, index) => {
      const result = results[index];
      return result?.id === id && result.status === 'ok' && result.code === 0;
    });
}

/**
 * @param {{clean: boolean, tree: string}} before
 * @param {{clean: boolean, tree: string}} after
 * @param {boolean} partial
 * @param {string[]} required
 * @param {{id: string, status: string, code: number | null}[]} results
 */
export function canRecordFullRun(before, after, partial, required, results) {
  return !partial && before.clean && after.clean && before.tree === after.tree && allStepsPassed(required, results);
}
