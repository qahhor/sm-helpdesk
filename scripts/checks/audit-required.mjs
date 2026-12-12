// Смена статуса и прав пишет журнал аудита (ТЗ 14.3; аудит удобства 06.12.2026, А10; план UX7, решение 1).
// Правило для кода src/modules (без тестов): функция, где есть `.update(<таблица>).set({ ... })` объектом с полем
// status, role, staffRole, orgRole, isActive или state, вызывает writeAudit в той же функции. Обратный вызов
// (withActor, map, transaction) считается частью функции, в которой записан. Засчитываются и помощники: функция
// этого файла, которая сама (или через другой помощник файла) вызывает writeAudit, и функции с окончанием AuditTx.
//
// Исключения:
// - таблица из AUDIT_EXEMPT_TABLES (технический статус, людям как событие не виден), у каждой причина;
// - разовая пометка строкой выше: `// audit-exempt: причина`. Пометка без причины сама нарушение.
//
// Смены через переменную (`set(next)`, `set({ ...set })`) разбором не видны: их держит интеграционный тест-перечень
// tests/integration/audit-required.test.ts.

import ts from 'typescript';

const STATUS_KEYS = new Set(['status', 'role', 'staffRole', 'orgRole', 'isActive', 'state']);
const MODULE_FILE = /^src\/modules\/(hd[a-z]+)\//;
const TEST_FILE = /\.(?:test|spec)\.tsx?$/;
const AUDIT_CALL = 'writeAudit';
const AUDIT_HELPER = /AuditTx$/;
const MARKER = /^\s*\/\/\s*audit-exempt\s*:?(.*)$/;

/**
 * Таблицы с техническим статусом: состояние машины доставки, очереди или кеша, а не решение человека. Ключ:
 * `модуль/имя таблицы в коде` (таблица принадлежит модулю, чужие таблицы модуль не пишет).
 * @type {Readonly<Record<string, string>>}
 */
export const AUDIT_EXEMPT_TABLES = Object.freeze({
  'hda/agentEvents': 'очередь событий AI-сотрудникам: отправлено, повтор, ошибка доставки; техническое состояние очереди',
  'hda/aiReplyTranslations': 'задача AI перевода ответа сотрудника: готовится, готово, предел, ошибка (решение 0361); отправку ответа с переводом пишет журнал сообщений',
  'hdh/calls': 'состояние звонка из событий АТС (звонит, разговор, завершён): факт телефонии, не решение человека; решения по звонку пишут call.*',
  'hdh/callTranscripts': 'задача расшифровки записи звонка: ждёт, готово, ошибка; запрос и чтение расшифровки пишут call.transcript_*',
  'hdk/kbAnswers': 'ответ AI по базе знаний: ждёт, дан, ответа нет; кеш ответа, а не решение человека',
  'hdk/releaseDraftJobs': 'задача AI для черновика выпуска: ждёт, готово, ошибка; сохранение черновика пишет kb.release_draft_saved',
  'hdk/kbQualityReports': 'отчёт AI-проверки качества статьи: ждёт, готов, ошибка; решения сотрудника по замечаниям пишут kb.quality_finding_resolved',
  'hdn/outbox': 'очередь писем и сообщений: в очереди, отправлено, пропущено, ошибка; повторы видны в журнале работы и на экране очереди',
  'hdt/agentAvailability': 'присутствие сотрудника в живом чате: система переводит в "Не на линии" по бездействию, это не смена прав',
  'hdw/webhookDeliveries': 'доставка вебхука: попытки и ответ сервера получателя; включение и выключение адреса пишет webhook.updated',
});

/** @param {import('typescript').Node} node */
const isFunctionLike = (node) =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node) || ts.isConstructorDeclaration(node);

/** @param {import('typescript').Node} node */
function nearestFunction(node) {
  for (let n = node.parent; n; n = n.parent) if (isFunctionLike(n)) return n;
  return undefined;
}

/** Обратный вызов, переданный аргументом (withActor, map, then): часть функции, где он записан. */
function isCallback(fn) {
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
  let child = fn;
  let parent = fn.parent;
  while (parent && (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent))) {
    child = parent;
    parent = parent.parent;
  }
  return Boolean(parent && (ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.arguments?.includes(child));
}

/** Функция, к которой относится узел: ближайшая, а для обратного вызова та, где он записан. */
function ownerOf(node) {
  let fn = nearestFunction(node);
  while (fn && isCallback(fn)) {
    const outer = nearestFunction(fn);
    if (!outer) break;
    fn = outer;
  }
  return fn;
}

/** Имя функции: объявление, константа, поле объекта, метод. */
function nameOf(fn) {
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn) || ts.isFunctionExpression(fn)) && fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  const parent = fn.parent;
  if (parent && (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) && parent.initializer === fn && ts.isIdentifier(parent.name)) return parent.name.text;
  return null;
}

/** Имя вызываемой функции: `f(...)`, `obj.f(...)`. */
function calleeName(call) {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return null;
}

/** @param {import('typescript').PropertyName} name */
function keyText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return null;
}

/** Имя таблицы в `.update(таблица)`: `tickets` или `schema.tickets`. */
function tableName(expr) {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return null;
}

/**
 * @param {string} path путь от корня репозитория
 * @param {string} text
 * @param {Set<string>} [used] сюда добавляются записи перечня исключений, которые сработали (поиск устаревших)
 * @returns {{ line: number; rule: string }[]}
 */
export function findMissingAudit(path, text, used) {
  const owner = MODULE_FILE.exec(path)?.[1];
  if (!owner || TEST_FILE.test(path) || !/\.tsx?$/.test(path)) return [];
  if (!text.includes('.update(') || !text.includes('.set(')) return [];
  const kind = path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const lines = text.split('\n');
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line;

  /** Вызовы по владельцу: какие имена вызывает каждая функция (вместе с обратными вызовами). */
  /** @type {Map<import('typescript').Node | undefined, Set<string>>} */
  const callsBy = new Map();
  /** @type {Map<string, import('typescript').Node>} */
  const functionsByName = new Map();
  /** @type {{ owner: import('typescript').Node | undefined; update: import('typescript').CallExpression; set: import('typescript').CallExpression; keys: string[]; table: string | null }[]} */
  const changes = [];

  /** @param {import('typescript').Node} node */
  const visit = (node) => {
    if (isFunctionLike(node)) {
      const name = nameOf(node);
      if (name && !functionsByName.has(name)) functionsByName.set(name, node);
    }
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      if (name) {
        const owner = ownerOf(node);
        if (!callsBy.has(owner)) callsBy.set(owner, new Set());
        callsBy.get(owner)?.add(name);
      }
      const callee = node.expression;
      const arg = node.arguments[0];
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'set' && arg && ts.isObjectLiteralExpression(arg)) {
        const inner = callee.expression;
        if (ts.isCallExpression(inner) && ts.isPropertyAccessExpression(inner.expression) && inner.expression.name.text === 'update' && inner.arguments[0]) {
          const keys = arg.properties
            .map((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) ? keyText(p.name) : null))
            .filter((k) => k !== null && STATUS_KEYS.has(k));
          if (keys.length > 0) changes.push({ owner: ownerOf(node), update: inner, set: node, keys: /** @type {string[]} */ (keys), table: tableName(inner.arguments[0]) });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  // Помощники файла, которые пишут журнал: сами или через другой помощник (до неподвижной точки).
  /** @type {Set<string>} */
  const auditing = new Set([AUDIT_CALL]);
  const writesAudit = (owner) => [...(callsBy.get(owner) ?? [])].some((name) => auditing.has(name) || AUDIT_HELPER.test(name));
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, fn] of functionsByName)
      if (!auditing.has(name) && writesAudit(fn)) {
        auditing.add(name);
        changed = true;
      }
  }

  /** Пометка над строкой: подряд идущие строки комментария выше. undefined - пометки нет, строка - причина. */
  const markerAbove = (line) => {
    for (let i = line - 1; i >= 0; i--) {
      const trimmed = lines[i].trim();
      if (!trimmed.startsWith('//')) return undefined;
      const match = MARKER.exec(lines[i]);
      if (match) return match[1].trim();
    }
    return undefined;
  };

  /** @type {{ line: number; rule: string }[]} */
  const found = [];
  for (const change of changes) {
    const exempt = change.table ? `${owner}/${change.table}` : null;
    if (exempt && Object.hasOwn(AUDIT_EXEMPT_TABLES, exempt)) {
      used?.add(exempt);
      continue;
    }
    if (writesAudit(change.owner)) continue;
    const updateLine = lineOf(change.update.expression.name);
    // Пометку ищем над началом выражения, над строкой .update( и над строкой .set(.
    let statement = change.update;
    while (statement.parent && !ts.isStatement(statement.parent) && !ts.isSourceFile(statement.parent) && !isFunctionLike(statement.parent)) statement = statement.parent;
    const candidates = [...new Set([lineOf(statement), lineOf(change.update.expression.name), lineOf(change.set.expression.name)])];
    const reasons = candidates.map(markerAbove).filter((r) => r !== undefined);
    const fields = change.keys.join(', ');
    if (reasons.some((r) => r.length > 0)) continue;
    if (reasons.length > 0) {
      found.push({ line: updateLine + 1, rule: `audit-required: у пометки audit-exempt нет причины, напишите после двоеточия, почему смена ${fields} не пишет журнал` });
      continue;
    }
    found.push({
      line: updateLine + 1,
      rule: `audit-required: смена ${fields}${change.table ? ` в ${change.table}` : ''} без writeAudit в той же функции; запишите журнал в той же транзакции, добавьте таблицу в перечень исключений scripts/checks/audit-required.mjs с причиной или поставьте строкой выше // audit-exempt: причина`,
    });
  }
  return found;
}

/**
 * Записи перечня исключений, которые не сработали ни разу: таблицу переименовали или смену статуса убрали.
 * @param {Set<string>} used
 * @returns {string[]}
 */
export function staleAuditExemptTables(used) {
  return Object.keys(AUDIT_EXEMPT_TABLES).filter((key) => !used.has(key));
}
