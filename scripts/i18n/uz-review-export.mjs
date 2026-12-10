// Пакет для вычитки узбекского носителем языка (план IMP1, решение 9; порядок вычитки в docs/i18n/uz-review.md).
// Выгружает строки интерфейса в CSV для Excel (ключ, русский, узбекский, область, видит ли клиент, пустой столбец для
// правки) и перечень узбекских документов с числом строк. Сначала то, что видит клиент. Перевод сам не меняется.
//
// Запуск: node scripts/i18n/uz-review-export.mjs [путь.csv]
//         по умолчанию .storage/i18n/uz-review.csv (папка .storage не попадает в git); документы рядом, в
//         <имя>-docs.csv.
// CSV: UTF-8 с BOM, разделитель точка с запятой, строки через CRLF, кавычки по правилам CSV (RFC 4180).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { flattenMessages } from './uz-reform-core.mjs';

const root = resolve(import.meta.dirname, '../..');
const DEFAULT_OUT = '.storage/i18n/uz-review.csv';

/**
 * Область ключа по префиксу и признак "видит клиент". Первое совпадение. Пространства имён клиента те же, что у правил
 * слов для клиента в scripts/checks/messages.mjs, плюс виджет и лента релизов; части для сотрудников внутри них
 * перечислены первыми.
 * @type {[RegExp, string, boolean][]}
 */
const AREAS = [
  [/^auth\.staff\./, 'auth', false],
  [/^mail\.(staff|oncall|opsAlert|inboundTest)/, 'mail', false],
  [/^channels\.site\.summary\./, 'channels', false],
  [/^channels\.bot\.forward\./, 'channels', false],
  [/^client\./, 'client', true],
  [/^widget\./, 'widget', true],
  [/^kb(Reader|Feedback|Comments)?\./, 'kb', true],
  [/^releaseReader\./, 'release', true],
  [/^auth\./, 'auth', true],
  [/^mail\./, 'mail', true],
  [/^bot\./, 'bot', true],
  [/^channels\./, 'channels', true],
  [/^common\./, 'common', true],
  [/^(agent|ReleaseEditor|ReleasePublication|KbBindings)\./, 'agent', false],
  [/^dev\./, 'dev', false],
];

/** Порядок вычитки областей: у клиента кабинет, виджет, справка, затем общее; у сотрудника рабочее место первым. */
const CLIENT_ORDER = ['client', 'widget', 'kb', 'release', 'auth', 'mail', 'bot', 'channels', 'common'];
const STAFF_ORDER = ['agent', 'auth', 'mail', 'channels', 'dev'];

/**
 * @param {string} key
 * @returns {{ area: string; client: boolean }}
 */
export function areaOf(key) {
  for (const [pattern, area, client] of AREAS) if (pattern.test(key)) return { area, client };
  return { area: key.split('.')[0] ?? key, client: false };
}

/** @typedef {{ key: string; ru: string; uz: string; area: string; client: boolean }} ReviewRow */

/**
 * Строки для вычитки: каждый ключ русского источника, сначала те, что видит клиент, затем по порядку областей, внутри
 * области в порядке файла.
 * @param {Map<string, string>} ru
 * @param {Map<string, string>} uz
 * @returns {ReviewRow[]}
 */
export function reviewRows(ru, uz) {
  const rank = (/** @type {ReviewRow} */ row) => {
    const order = row.client ? CLIENT_ORDER : STAFF_ORDER;
    const at = order.indexOf(row.area);
    return at < 0 ? order.length : at;
  };
  return [...ru].map(([key, text]) => ({ key, ru: text, uz: uz.get(key) ?? '', ...areaOf(key) })).sort((a, b) => Number(b.client) - Number(a.client) || rank(a) - rank(b));
}

/**
 * Ячейка CSV: в кавычках, если есть разделитель, кавычка, перевод строки или пробел по краям; кавычки удваиваются.
 * @param {string} value
 */
export function csvCell(value) {
  return /[;"\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/**
 * CSV для Excel: BOM, точка с запятой, CRLF.
 * @param {string[][]} rows
 */
export function toCsv(rows) {
  return `﻿${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
}

/** @typedef {{ path: string; lines: number; client: boolean; draft: boolean }} DocRow */

/**
 * Порядок документов: политика, справка клиента, согласие на AI (его подписывает организация клиента), справка и
 * памятка сотрудника, остальные. Черновик политики для юриста в портале не показывается: утверждённый текст лежит в
 * content/legal.
 */
const DOC_ORDER = ['content/legal/', 'docs/guides/client', 'docs/legal/ai-consent', 'docs/guides/staff.', 'docs/guides/'];
/** Пометка черновика, как в scripts/checks/guides.mjs. */
const DRAFT_MARK = /^> \*\*Qoralama\.?\*\*/m;
const NOT_CLIENT = [/(^|\/)staff[^/]*$/, /^docs\/legal\/privacy-draft\./];

/**
 * Узбекские документы: число строк, видит ли клиент (документы сотрудника называются staff*), пометка черновика
 * "Qoralama" в начале. Сначала то, что видит клиент.
 * @param {string[]} paths пути от корня репозитория через /
 * @param {(path: string) => string} read
 * @returns {DocRow[]}
 */
export function docRows(paths, read) {
  const rank = (/** @type {string} */ path) => {
    const at = DOC_ORDER.findIndex((prefix) => path.startsWith(prefix));
    return at < 0 ? DOC_ORDER.length : at;
  };
  return paths
    .map((path) => {
      const text = read(path);
      const lines = text === '' ? 0 : text.split(/\r?\n/).length - (/\r?\n$/.test(text) ? 1 : 0);
      return { path, lines, client: !NOT_CLIENT.some((pattern) => pattern.test(path)), draft: DRAFT_MARK.test(text) };
    })
    .sort((a, b) => Number(b.client) - Number(a.client) || rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
}

/** Каталоги, где узбекских документов портала нет. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', '.storage', '.claude', '.superpowers', 'graphify-out', 'test-results', 'playwright-report', 'coverage', 'dist', 'out', 'build']);

/** @returns {string[]} */
function findUzDocs(dir = root) {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...findUzDocs(resolve(dir, entry.name)));
    } else if (entry.name.endsWith('.uz.md')) out.push(relative(root, resolve(dir, entry.name)).split(sep).join('/'));
  }
  return out;
}

const yesNo = (/** @type {boolean} */ value) => (value ? 'да' : 'нет');

function main() {
  const out = resolve(root, process.argv[2] ?? DEFAULT_OUT);
  const docsOut = out.replace(/(\.csv)?$/i, '-docs.csv');
  const read = (/** @type {string} */ path) => readFileSync(resolve(root, path), 'utf8');
  const rows = reviewRows(flattenMessages(JSON.parse(read('messages/ru.json'))), flattenMessages(JSON.parse(read('messages/uz.json'))));
  const docs = docRows(findUzDocs(), read);
  mkdirSync(dirname(out), { recursive: true });
  mkdirSync(dirname(docsOut), { recursive: true });
  writeFileSync(out, toCsv([['Ключ', 'Русский', 'Узбекский', 'Область', 'Видит клиент', 'Правка'], ...rows.map((r) => [r.key, r.ru, r.uz, r.area, yesNo(r.client), ''])]));
  writeFileSync(docsOut, toCsv([['Документ', 'Строк', 'Видит клиент', 'Черновик (Qoralama)', 'Правка'], ...docs.map((d) => [d.path, String(d.lines), yesNo(d.client), yesNo(d.draft), ''])]));
  const clientRows = rows.filter((r) => r.client).length;
  console.log(`Строки интерфейса: ${rows.length} (видит клиент ${clientRows}, сотрудник ${rows.length - clientRows}) -> ${relative(root, out)}`);
  console.log(`Документы: ${docs.length} -> ${relative(root, docsOut)}`);
  for (const d of docs) console.log(`  ${d.client ? 'клиент   ' : 'сотрудник'} ${String(d.lines).padStart(4)} строк  ${d.path}${d.draft ? ' (Qoralama)' : ''}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
