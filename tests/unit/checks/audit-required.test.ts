import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';

// Тест читает весь репозиторий или запускает eslint: при полном прогоне под нагрузкой 5 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 30_000 });
import { AUDIT_EXEMPT_TABLES, findMissingAudit, staleAuditExemptTables } from '../../../scripts/checks/audit-required.mjs';

// Смена статуса и прав пишет журнал аудита в той же функции (аудит удобства 06.12.2026, А10; план UX7, решение 1).
// Правило разбирает TypeScript: `.update(таблица).set({ status | role | staffRole | orgRole | isActive | state })`
// без вызова writeAudit в той же функции - нарушение. Технические таблицы в перечне исключений, разовое исключение
// пометкой `// audit-exempt: причина` строкой выше.

const path = 'src/modules/hdx/core/x.ts';
const lines = (text: string, file = path) => findMissingAudit(file, text).map((v) => v.line);

test('смена статуса без writeAudit попадает в проверку с номером строки', () => {
  const text = [
    'export async function close(tx: Tx, id: string) {',
    '  await tx',
    '    .update(tickets)',
    "    .set({ status: 'closed' })",
    '    .where(eq(tickets.id, id));',
    '}',
  ].join('\n');
  const found = findMissingAudit(path, text);
  expect(found.map((v) => v.line)).toEqual([3]);
  expect(found[0]?.rule).toMatch(/writeAudit/);
  expect(found[0]?.rule).toMatch(/status/);
});

test.each(['status', 'role', 'staffRole', 'orgRole', 'isActive', 'state'])('поле %s проверяется', (key) => {
  expect(lines(`async function f(tx) { await tx.update(t).set({ ${key}: x }); }`)).toEqual([1]);
});

test('сокращённая запись поля и ключ в кавычках тоже проверяются', () => {
  expect(lines('async function f(tx, status) { await tx.update(t).set({ status, updatedOn: now }); }')).toEqual([1]);
  expect(lines("async function f(tx) { await tx.update(t).set({ 'role': 'admin' }); }")).toEqual([1]);
});

test('с writeAudit в той же функции, в том числе внутри withActor и цикла, нарушения нет', () => {
  const text = [
    'export async function close(actor, id) {',
    '  return withActor(actor, async (tx) => {',
    "    await tx.update(tickets).set({ status: 'closed' }).where(eq(tickets.id, id));",
    "    await writeAudit(tx, { action: 'ticket.status_changed', objectType: 'ticket', objectId: id });",
    '  });',
    '}',
    'export async function closeMany(tx, ids) {',
    "  await Promise.all(ids.map((id) => tx.update(tickets).set({ status: 'closed' })));",
    "  await writeAudit(tx, { action: 'ticket.status_changed', objectType: 'ticket' });",
    '}',
  ].join('\n');
  expect(lines(text)).toEqual([]);
});

test('запись в соседней функции не засчитывается', () => {
  const text = [
    "async function a(tx) { await tx.update(t).set({ status: 'x' }); }",
    "async function b(tx) { await writeAudit(tx, { action: 'ticket.created', objectType: 'ticket' }); }",
  ].join('\n');
  expect(lines(text)).toEqual([1]);
});

test('помощник этого файла, который пишет журнал, засчитывается', () => {
  const text = [
    'async function auditStatus(tx, id) {',
    "  await writeAudit(tx, { action: 'ticket.status_changed', objectType: 'ticket', objectId: id });",
    '}',
    'const auditTwice = async (tx, id) => auditStatus(tx, id);',
    "export async function close(tx, id) { await tx.update(t).set({ status: 'closed' }); await auditTwice(tx, id); }",
  ].join('\n');
  expect(lines(text)).toEqual([]);
});

test('помощник с окончанием AuditTx засчитывается', () => {
  expect(lines("async function f(tx) { await tx.update(t).set({ status: 'x' }); await statusAuditTx(tx, 1); }")).toEqual([]);
});

test('таблица из перечня исключений не проверяется, у каждой записи перечня есть причина', () => {
  const [key] = Object.keys(AUDIT_EXEMPT_TABLES);
  expect(key).toBeDefined();
  const [module, table] = (key ?? '').split('/');
  expect(lines(`async function f(tx) { await tx.update(${table}).set({ status: 'sent' }); }`, `src/modules/${module}/core/y.ts`)).toEqual([]);
  // То же имя таблицы в другом модуле исключением не является.
  expect(lines(`async function f(tx) { await tx.update(${table}).set({ status: 'sent' }); }`, 'src/modules/hdzz/core/y.ts')).toEqual([1]);
  for (const [name, reason] of Object.entries(AUDIT_EXEMPT_TABLES)) {
    expect(name).toMatch(/^hd[a-z]\/[A-Za-z0-9]+$/);
    expect(String(reason).trim().length, name).toBeGreaterThan(10);
  }
});

test('пометка audit-exempt с причиной строкой выше снимает нарушение', () => {
  const text = [
    'async function f(tx) {',
    '  // audit-exempt: техническое состояние доставки, людям не показывается',
    "  await tx.update(t).set({ state: 'sent' });",
    '}',
  ].join('\n');
  expect(lines(text)).toEqual([]);
});

test('пометка над многострочной цепочкой и над блоком комментариев тоже действует', () => {
  const text = [
    'async function f(tx) {',
    '  // audit-exempt: состояние очереди',
    '  // второй строкой пояснение',
    '  await tx',
    '    .update(t)',
    "    .set({ state: 'sent' });",
    '}',
  ].join('\n');
  expect(lines(text)).toEqual([]);
});

test('пометка без причины - нарушение', () => {
  const text = ['async function f(tx) {', '  // audit-exempt:', "  await tx.update(t).set({ state: 'sent' });", '}'].join('\n');
  const found = findMissingAudit(path, text);
  expect(found.map((v) => v.line)).toEqual([3]);
  expect(found[0]?.rule).toMatch(/причин/);
});

test('пометка не над этой строкой не действует', () => {
  const text = ['// audit-exempt: где-то выше', 'const a = 1;', "async function f(tx) { await tx.update(t).set({ state: 'sent' }); }"].join('\n');
  expect(lines(text)).toEqual([3]);
});

test('другие поля и вставка без проверки', () => {
  const text = [
    'async function f(tx) {',
    '  await tx.update(t).set({ title: x, updatedOn: now });',
    "  await tx.insert(t).values({ status: 'new' });",
    "  const o = { status: 'x' };",
    '  await tx.update(t).set(next);',
    '}',
  ].join('\n');
  expect(lines(text)).toEqual([]);
});

test('проверяется только код модулей: тесты и другие папки нет', () => {
  const text = "async function f(tx) { await tx.update(t).set({ status: 'x' }); }";
  expect(lines(text, 'src/modules/hdx/core/x.test.ts')).toEqual([]);
  expect(lines(text, 'src/app/x.ts')).toEqual([]);
  expect(lines(text, 'tests/integration/x.test.ts')).toEqual([]);
  expect(lines(text, 'scripts/db/x.ts')).toEqual([]);
});

test('несработавшая запись перечня исключений называется устаревшей', () => {
  const used = new Set<string>();
  const [key] = Object.keys(AUDIT_EXEMPT_TABLES);
  const [module, table] = (key ?? '').split('/');
  findMissingAudit(`src/modules/${module}/core/y.ts`, `async function f(tx) { await tx.update(${table}).set({ status: 'sent' }); }`, used);
  expect([...used]).toEqual([key]);
  expect(staleAuditExemptTables(used)).not.toContain(key);
  expect(staleAuditExemptTables(new Set())).toEqual(Object.keys(AUDIT_EXEMPT_TABLES));
});

test('код модулей проекта проходит проверку, каждое исключение перечня нужно', () => {
  const used = new Set<string>();
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src/modules'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.tsx?$/.test(f));
  const problems = files.flatMap((file) => {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return [];
    }
    return findMissingAudit(file, text, used).map((v) => `${file}:${v.line} ${v.rule}`);
  });
  expect(problems).toEqual([]);
  expect(staleAuditExemptTables(used)).toEqual([]);
  // Читает все файлы src/modules: под нагрузкой полного прогона дольше 5 секунд (план AU2, И3-4).
}, 30_000);
