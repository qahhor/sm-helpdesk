// Индекс решений docs/decisions/README.md (план HO1, В3): номер, заголовок, дата, файл. Собирается из первых строк
// файлов решений, руками не правится. Запуск: node scripts/docs/decisions-index.mjs; pnpm check падает, если
// индекс отстал от каталога.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
export const DECISIONS_DIR = resolve(root, 'docs/decisions');
export const INDEX_FILE = resolve(DECISIONS_DIR, 'README.md');

const FILE_NAME = /^(\d{4})-[a-z0-9-]+\.md$/;
const DATE = /(\d{2}\.\d{2}\.\d{4})/;

/**
 * @param {string} name имя файла решения
 * @param {string} text его содержимое
 * @returns {{ number: string; title: string; date: string; file: string }}
 */
export function describeDecision(name, text) {
  const number = FILE_NAME.exec(name)?.[1] ?? '';
  const lines = text.split('\n');
  const heading = lines.find((line) => line.startsWith('# ')) ?? '';
  // Заголовок вида "# 0567. Название" или "# Название": номер и точка в начале убираются, он уже в первой колонке.
  const title = heading
    .replace(/^#\s+/, '')
    .replace(/^\d{4}[.:]?\s*/, '')
    .replace(/\|/g, '/')
    .trim();
  // Дата: первая дата вида ДД.ММ.ГГГГ в заголовке или первых строках после него.
  const date = DATE.exec(lines.slice(0, 8).join('\n'))?.[1] ?? '';
  return { number, title, date, file: name };
}

/**
 * @param {{ name: string; text: string }[]} files файлы каталога решений
 * @returns {string} текст индекса
 */
export function buildIndex(files) {
  const rows = files
    .filter((file) => FILE_NAME.test(file.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((file) => describeDecision(file.name, file.text));
  const seen = new Map();
  for (const row of rows) seen.set(row.number, (seen.get(row.number) ?? 0) + 1);
  const repeated = [...seen].filter(([, count]) => count > 1).map(([number]) => number);
  const head = [
    '# Решения: индекс',
    '',
    'Файл собирает `node scripts/docs/decisions-index.mjs`, руками он не правится. Новое решение: следующий свободный',
    'номер (`ls docs/decisions`), файл `NNNN-имя.md` с заголовком `# NNNN. Название` и датой в первых строках, затем',
    'пересборка индекса. Правила: `CONTRIBUTING.md`, раздел 6.',
    '',
    `Всего решений: ${rows.length}.${repeated.length > 0 ? ` Номера, занятые дважды: ${repeated.join(', ')} (ссылку на такое решение давай с именем файла).` : ''}`,
    '',
    '| Номер | Решение | Дата | Файл |',
    '|---|---|---|---|',
  ];
  const body = rows.map((row) => `| ${row.number} | ${row.title} | ${row.date} | [${row.file}](${row.file}) |`);
  return [...head, ...body, ''].join('\n');
}

/** @returns {{ name: string; text: string }[]} */
function readDecisions() {
  return readdirSync(DECISIONS_DIR)
    .filter((name) => FILE_NAME.test(name))
    .map((name) => ({ name, text: readFileSync(resolve(DECISIONS_DIR, name), 'utf8') }));
}

/** @returns {string[]} нарушения для pnpm check: индекс отстал от каталога */
export function decisionsIndexOutOfDate() {
  let current = '';
  try {
    current = readFileSync(INDEX_FILE, 'utf8').replace(/\r\n/g, '\n');
  } catch {
    current = '';
  }
  return current === buildIndex(readDecisions()) ? [] : ['docs/decisions/README.md устарел: выполните node scripts/docs/decisions-index.mjs'];
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  writeFileSync(INDEX_FILE, buildIndex(readDecisions()));
  console.log(`Индекс решений записан: ${INDEX_FILE}`);
}
