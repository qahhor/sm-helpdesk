import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { SENSITIVE_SETTINGS } from '@/modules/hdc/admin-alerts';
import { type FunctionDef, functionValue } from '@/modules/hdc/setting-registry';
import { ALLOWED_DOMAINS_SETTING, KB_AI_AUTHORING_SETTING, KB_ANSWER_CLARIFY_SETTING, KB_ANSWER_ENABLED_SETTING, KB_CURRENT_PRODUCT_VERSION_SETTING, KB_POPULAR_QUERIES_SETTING } from '@/modules/hdk/pref';
import { FUNCTION_GROUPS, FUNCTIONS, SETTINGS } from '@/settings-registry';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';

// Реестр настроек портала (план HDC2, 1.1; решение 0658): каждый код, который читает или пишет портал, описан один раз.

const SRC = resolve(import.meta.dirname, '../../src/modules');
const CALLS = new Set(['readSetting', 'readSettings', 'readSettingTx', 'readTimingSettingTx', 'lockSettingTx', 'writeSettingTx']);
const CODE = /^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$/;
/** Обёртки, которым код настройки приходит параметром: сами коды видны там, где обёртку вызывают. */
const PASS_THROUGH = ['code', 'codes', 'def.code'];

function sources(dir: string): { path: string; tree: ts.SourceFile }[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.ts$/.test(entry.name))
    .map((entry) => resolve(entry.parentPath, entry.name))
    .map((path) => ({ path, text: readFileSync(path, 'utf8') }))
    // Разбирать все файлы долго: нужны вызовы чтения и записи и константы с кодами.
    .filter(({ text }) => /Setting(?:s|Tx)?\(|const [A-Z][A-Z0-9_]*(?:: [^=]+)? = (?:'[a-z0-9]+\.[a-z0-9_.]+'|\{|\[)/.test(text))
    .map(({ path, text }) => ({ path, tree: ts.createSourceFile(path, text, ts.ScriptTarget.Latest) }));
}

/** Все строки вида "раздел.имя" внутри выражения. */
function codesIn(node: ts.Node): string[] {
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n) && CODE.test(n.text)) found.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

// Тест разбирает исходники всех модулей: на занятой машине это дольше обычных 5 секунд.
test('каждый код из вызовов чтения и записи настроек есть в реестре', { timeout: 30_000 }, () => {
  const files = sources(SRC);
  const constants = new Map<string, Set<string>>();
  const links: [Set<string>, ts.Node][] = [];
  const calls: { path: string; tree: ts.SourceFile; arg: ts.Expression }[] = [];
  for (const { path, tree } of files) {
    const visit = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && /^[A-Z][A-Z0-9_]+$/.test(n.name.text) && n.initializer) {
        const own = constants.get(n.name.text) ?? new Set<string>();
        for (const code of codesIn(n.initializer)) own.add(code);
        constants.set(n.name.text, own);
        // Таблица кодов из констант: { waitingReminderDays: WAITING_REMINDER_SETTING }.
        links.push([own, n.initializer]);
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && CALLS.has(n.expression.text)) {
        const arg = n.arguments[n.expression.text.endsWith('Tx') ? 1 : 0];
        if (arg && !PASS_THROUGH.includes(arg.getText(tree))) calls.push({ path, tree, arg });
      }
      ts.forEachChild(n, visit);
    };
    visit(tree);
  }
  for (const [own, initializer] of links) {
    const visit = (n: ts.Node) => {
      if (ts.isIdentifier(n)) for (const code of constants.get(n.text) ?? []) own.add(code);
      ts.forEachChild(n, visit);
    };
    visit(initializer);
  }
  const known = new Set(SETTINGS.map((def) => def.code));
  const missing: string[] = [];
  for (const { path, tree, arg } of calls) {
    const codes = new Set(codesIn(arg));
    const names = (node: ts.Node) => {
      // Константа из прописных букв; у AI_SETTINGS.enabled берутся все коды объекта: лишнее не мешает.
      if (ts.isIdentifier(node) && /^[A-Z][A-Z0-9_]+$/.test(node.text)) for (const code of constants.get(node.text) ?? []) codes.add(code);
      ts.forEachChild(node, names);
    };
    names(arg);
    if (codes.size === 0) missing.push(`${path.slice(SRC.length + 1)}: непонятный код ${arg.getText(tree)}`);
    for (const code of codes) if (!known.has(code)) missing.push(`${path.slice(SRC.length + 1)}: ${code}`);
  }
  expect(calls.length).toBeGreaterThan(80);
  expect(missing).toEqual([]);
});

test('код и ключ описаны один раз, у функции есть группа и способ изменения', () => {
  const codes = SETTINGS.map((def) => def.code);
  expect(codes.filter((code, i) => codes.indexOf(code) !== i)).toEqual([]);
  const keys = FUNCTIONS.map((def) => def.key);
  expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
  for (const def of FUNCTIONS) {
    expect(FUNCTION_GROUPS, def.key).toContain(def.group);
    // Экран правки обязателен, если менять надо там.
    if (def.edit === 'screen') expect(def.screen, def.key).toMatch(/^\/agent\//);
  }
});

test('коды базы знаний в реестре совпадают с константами модуля', () => {
  const codes = SETTINGS.filter((def) => def.owner === 'hdk').map((def) => def.code).sort();
  expect(codes).toEqual([ALLOWED_DOMAINS_SETTING, KB_AI_AUTHORING_SETTING, KB_ANSWER_CLARIFY_SETTING, KB_ANSWER_ENABLED_SETTING, KB_CURRENT_PRODUCT_VERSION_SETTING, KB_POPULAR_QUERIES_SETTING].sort());
});

test('чувствительные функции реестра и сигналы о действиях администратора называют одни коды', () => {
  expect([...SENSITIVE_SETTINGS].sort()).toEqual(FUNCTIONS.filter((def) => def.sensitive).map((def) => def.code).sort());
});

const byCode = (code: string) => FUNCTIONS.find((def) => def.code === code) as FunctionDef;

test('умолчания прежние: без строки включены только разбор обращений, кандидаты и кампании обзвона', () => {
  const on = FUNCTIONS.filter((def) => functionValue(def, undefined) === true).map((def) => def.code).sort();
  expect(on).toEqual(['ai.triage_enabled', 'candidates.enabled', 'cc1.campaigns']);
  expect(functionValue(byCode('ai.free.mode'), undefined)).toBe('off');
  expect(functionValue(byCode('ideas.vote_mode'), undefined)).toBe('per_user');
});

test('непонятное значение даёт умолчание, а не включение', () => {
  for (const raw of ['true', 1, null, {}, []]) {
    expect(functionValue(byCode('nps.survey_enabled'), raw)).toBe(false);
    expect(functionValue(byCode('retention.tickets_enabled'), raw)).toBe(false);
    expect(functionValue(byCode('cc1.campaigns'), raw)).toBe(true);
    expect(functionValue(byCode('ai.free.mode'), raw)).toBe('off');
  }
  expect(functionValue(byCode('cc1.campaigns'), false)).toBe(false);
});

test('составные настройки: мини-игра, удержание и признаки оттока показывают включение по своим полям', () => {
  expect(functionValue(byCode('chat.wait_game'), { enabled: true, seconds: 20 })).toBe(true);
  expect(functionValue(byCode('chat.wait_game'), { enabled: true, seconds: 1 })).toBe(false);
  expect(functionValue(byCode('care.pilot'), { enabled: true, ownerId: null })).toBe(true);
  expect(functionValue(byCode('care.prevention'), { seats: false, logins: true, calendar: false })).toBe(true);
  expect(functionValue(byCode('care.prevention'), { seats: false, logins: false, calendar: false })).toBe(false);
});

test('у каждой функции есть название и последствия на трёх языках', () => {
  for (const [lang, messages] of Object.entries({ ru, uz, en })) {
    const items = messages.agent.settings.functions.items as Record<string, { title?: string; text?: string }>;
    expect(Object.keys(items).sort(), lang).toEqual(FUNCTIONS.map((def) => def.key).sort());
    for (const def of FUNCTIONS) {
      expect(items[def.key]?.title, `${lang} ${def.key}`).toBeTruthy();
      expect(items[def.key]?.text, `${lang} ${def.key}`).toBeTruthy();
    }
  }
});
