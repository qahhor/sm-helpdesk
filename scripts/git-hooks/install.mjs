#!/usr/bin/env node
// Ставит хук pre-push ворот слияния (решение 0575, п. 19): pnpm hooks. Один раз на клон: хук лежит в общей папке git
// и действует во всех рабочих копиях (worktree). Чужой хук pre-push не перезаписывается.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MARK = '# smartup-hub: ворота слияния в main';
const root = resolve(import.meta.dirname, '..', '..');
const git = (/** @type {string[]} */ args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

let hooksDir = '';
try {
  hooksDir = git(['config', '--get', 'core.hooksPath']);
} catch {
  // своя папка хуков не задана
}
hooksDir = resolve(root, hooksDir || resolve(git(['rev-parse', '--git-common-dir']), 'hooks'));
const target = resolve(hooksDir, 'pre-push');

if (existsSync(target) && !readFileSync(target, 'utf8').includes(MARK)) {
  console.error(`В ${target} уже есть чужой хук pre-push. Перенесите его вручную или вызовите из него scripts/git-hooks/pre-push.mjs.`);
  process.exit(1);
}

// Рабочая копия старой ветки может ещё не иметь сценария хука: тогда отправка в main останавливается, остальное идёт.
const hook = `#!/bin/sh
${MARK} (решение 0575, п. 19). Ставит pnpm hooks, правится в scripts/git-hooks/install.mjs.
script="$(git rev-parse --show-toplevel)/scripts/git-hooks/pre-push.mjs"
if [ -f "$script" ]; then
  exec node "$script" "$@"
fi
while read -r _local _sha remote _old; do
  if [ "$remote" = "refs/heads/main" ]; then
    echo "Отправка в main остановлена: в этой рабочей копии нет scripts/git-hooks/pre-push.mjs." >&2
    exit 1
  fi
done
exit 0
`;
mkdirSync(hooksDir, { recursive: true });
writeFileSync(target, hook);
chmodSync(target, 0o755);
console.log(`Хук pre-push поставлен: ${target}`);
