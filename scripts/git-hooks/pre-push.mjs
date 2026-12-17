#!/usr/bin/env node
// Хук pre-push: ворота слияния в main без GitHub Actions (решение 0575, п. 19). Ставится командой pnpm hooks.
//
// git передаёт на вход строки "<локальная ссылка> <коммит> <удалённая ссылка> <прежний коммит>". Отправка в
// refs/heads/main проходит, только если для дерева отправляемого коммита есть отметка зелёного полного прогона
// (scripts/full-run/green.mjs). Ветки сессий, теги и удаление ссылок хук не проверяет. Обход git push --no-verify
// только с согласия владельца.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isGreen, treeOf } from '../full-run/green.mjs';

const ZERO = /^0+$/;
const PROTECTED = 'refs/heads/main';

/**
 * Отправки в main без отметки.
 * @param {string} input вход хука
 * @param {(sha: string) => boolean} green есть ли отметка для коммита
 * @returns {{ ref: string; sha: string }[]}
 */
export function blockedPushes(input, green) {
  const blocked = [];
  for (const row of input.split('\n')) {
    const [, sha, remoteRef] = row.trim().split(/\s+/);
    if (!sha || remoteRef !== PROTECTED || ZERO.test(sha)) continue;
    if (!green(sha)) blocked.push({ ref: remoteRef, sha });
  }
  return blocked;
}

function main() {
  const root = resolve(import.meta.dirname, '..', '..');
  const blocked = blockedPushes(readFileSync(0, 'utf8'), (sha) => isGreen(root, treeOf(root, sha)));
  if (blocked.length === 0) return 0;
  for (const { ref, sha } of blocked) console.error(`Отправка в ${ref} остановлена: для коммита ${sha.slice(0, 8)} нет зелёного полного прогона.`);
  console.error('Запустите pnpm full на этом коммите (чистая рабочая копия, без --changed, --only, --skip и --from) и повторите отправку.');
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main());
