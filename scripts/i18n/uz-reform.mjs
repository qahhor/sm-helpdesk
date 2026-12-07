// Переводит узбекские тексты портала в новую запись латиницы (õ, ğ, ş, ç; решение владельца от 08.12.2026):
// строки интерфейса messages/uz.json, столбец uz в glossary.csv и узбекские документы docs/guides и docs/legal.
//
// Запуск: node scripts/i18n/uz-reform.mjs --check   ничего не пишет; код выхода 1 и список того, что изменилось бы
//         node scripts/i18n/uz-reform.mjs --write   записывает файлы
// Повторный запуск ничего не меняет. Строки интерфейса проверяет и pnpm check (scripts/checks/run-all.mjs).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { englishWords, flattenMessages, mapIcuText, toReformGlossaryCsv, toReformMarkdown, toReformMessage } from './uz-reform-core.mjs';

const root = resolve(import.meta.dirname, '../..');
const MESSAGES = 'messages/uz.json';
const MESSAGES_EN = 'messages/en.json';
const GLOSSARY = 'glossary.csv';
/** Узбекские документы; английская версия рядом даёт слова, которые не переводятся. */
const DOCS = ['docs/guides/client.uz.md', 'docs/guides/staff.uz.md', 'docs/guides/staff-channels-memo.uz.md', 'docs/legal/privacy-draft.uz.md', 'docs/legal/ai-consent-draft.uz.md'];
/** Названия, которые остаются как есть в любом документе, даже если английская версия их не называет. */
const NAMES = ['WhatsApp', 'Chrome', 'Smartup', 'Telegram', 'Excel', 'GitHub', 'Anthropic', 'Typesense', 'Playwright', 'Shift', 'Markdown'];

/** Разметка строки без текста: подстановки, заголовки и ключи веток, теги. Перевод её не меняет. */
const markup = (/** @type {string} */ text) => mapIcuText(text, () => '');

/**
 * @param {unknown} tree
 * @param {Map<string, string>} en
 * @param {string} prefix
 * @param {string[]} changed
 * @returns {unknown}
 */
function reformTree(tree, en, prefix, changed) {
  if (typeof tree === 'string') {
    const out = toReformMessage(tree, en.get(prefix) ?? '');
    if (markup(out) !== markup(tree)) throw new Error(`${MESSAGES} ${prefix}: перевод изменил разметку строки`);
    if (out !== tree) changed.push(prefix);
    return out;
  }
  if (tree === null || typeof tree !== 'object' || Array.isArray(tree)) return tree;
  return Object.fromEntries(Object.entries(tree).map(([key, value]) => [key, reformTree(value, en, prefix ? `${prefix}.${key}` : key, changed)]));
}

/** @returns {{ path: string; before: string; after: string; changed: string[] }[]} */
export function reformPlan() {
  const plan = [];
  const read = (/** @type {string} */ path) => readFileSync(resolve(root, path), 'utf8');

  const raw = read(MESSAGES);
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  /** @type {string[]} */
  const keys = [];
  const tree = reformTree(JSON.parse(raw), flattenMessages(JSON.parse(read(MESSAGES_EN))), '', keys);
  const json = `${JSON.stringify(tree, null, 2)}\n`;
  plan.push({ path: MESSAGES, before: raw, after: eol === '\n' ? json : json.replaceAll('\n', eol), changed: keys });

  const csv = read(GLOSSARY);
  plan.push({ path: GLOSSARY, before: csv, after: toReformGlossaryCsv(csv), changed: [] });

  for (const path of DOCS) {
    if (!existsSync(resolve(root, path))) continue;
    const text = read(path);
    const enPath = path.replace('.uz.md', '.en.md');
    const english = englishWords([...(existsSync(resolve(root, enPath)) ? [read(enPath)] : []), ...NAMES]);
    plan.push({ path, before: text, after: toReformMarkdown(text, english), changed: [] });
  }
  return plan;
}

if (import.meta.main) {
  const mode = process.argv[2];
  if (mode !== '--check' && mode !== '--write') {
    console.error('Запуск: node scripts/i18n/uz-reform.mjs --check | --write');
    process.exit(2);
  }
  const stale = reformPlan().filter((item) => item.after !== item.before);
  for (const item of stale) {
    if (mode === '--write') writeFileSync(resolve(root, item.path), item.after);
    console.log(`${item.path}: ${mode === '--write' ? 'переведён в новую запись' : 'не в новой записи'}${item.changed.length > 0 ? `, строк: ${item.changed.length}` : ''}`);
    if (mode === '--check') for (const key of item.changed) console.log(`  ${key}`);
  }
  if (stale.length === 0) console.log('Узбекские тексты в новой записи, менять нечего');
  if (mode === '--check' && stale.length > 0) process.exit(1);
}
