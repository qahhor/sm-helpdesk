// Системный актор на пути запроса (план HDC2, 2.1; решение 0664). Система видит строки всех организаций, поэтому
// функция, которая получила человека, посетителя или AI-сотрудника, открывает системную транзакцию только через
// именованное исключение с причиной и областью (system-on-request-allowed.json).
//
// Путь запроса: у функции есть параметр типа ClientContext, StaffContext, StaffActor и подобных, либо она сама берёт
// актора запроса (requireStaffActor, requireClientActor и другие). Системная транзакция: withActor или withIdentity с
// актором { type: 'system' } прямо, через константу, через помощника вида system('задача') или через функцию того же
// файла, у которой нет своего актора. Вызов функции другого файла не прослеживается: её проверяет этот же разбор там,
// где она написана, если она знает о человеке. Поэтому исключение ставится и на функции-помощники с признаком request.
import ts from 'typescript';

const REQUEST_TYPE = /\b(?:Client|Staff|Agent|Public|Portal|Visitor)(?:Context|Actor)\b/;
/** Человек под другим именем типа: ctx, viewer, staff. Системный актор в типе снимает признак. */
const REQUEST_NAME = /^(?:ctx|viewer|reader|staff|client|visitor|author)$/;
const REQUEST_CALL = /^(?:require|get|current|optional)\w*(?:Staff|Client|Agent|Portal|Visitor)\w*(?:Actor|Context)$/;
const OPEN = new Set(['withActor', 'withIdentity']);

/** @param {ts.Node} node */
const isSystemLiteral = (node) =>
  ts.isObjectLiteralExpression(node) &&
  node.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'type' && ts.isStringLiteral(p.initializer) && p.initializer.text === 'system');

/** Снимает as, satisfies и скобки. @param {ts.Expression} node @returns {ts.Expression} */
const bare = (node) => (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) ? bare(node.expression) : node);

/** @param {ts.Node} node */
const isFunction = (node) => ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node);

/** Возвращает ли функция системного актора: стрелка с литералом или return литерала. @param {ts.Node} fn */
function returnsSystem(fn) {
  const body = /** @type {ts.FunctionLikeDeclaration} */ (fn).body;
  if (!body) return false;
  if (!ts.isBlock(body)) return isSystemLiteral(bare(/** @type {ts.Expression} */ (body)));
  return body.statements.some((s) => ts.isReturnStatement(s) && s.expression && isSystemLiteral(bare(s.expression)));
}

/**
 * Функции верхнего уровня файла, которые на пути запроса открывают системную транзакцию.
 * @param {string} path
 * @param {string} text
 * @returns {{ name: string; line: number }[]}
 */
export function systemOnRequest(path, text) {
  if (!/^src\/.*\.tsx?$/.test(path) || !/['"]system['"]/.test(text) || !/\bwith(?:Actor|Identity)\b/.test(text)) return [];
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  /** @type {Map<string, ts.Node>} */
  const functions = new Map();
  /** Имена констант и помощников, которые дают системного актора. @type {Set<string>} */
  const systemNames = new Set();
  /** @param {ts.Node} node */
  const names = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
      const value = bare(node.initializer);
      if (isSystemLiteral(value)) systemNames.add(node.name.text);
      else if (isFunction(value) && returnsSystem(value)) systemNames.add(node.name.text);
    }
    if (ts.isFunctionDeclaration(node) && node.name && returnsSystem(node)) systemNames.add(node.name.text);
    ts.forEachChild(node, names);
  };
  names(source);
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement)) functions.set(statement.name?.text ?? 'default', statement);
    if (ts.isExportAssignment(statement) && isFunction(bare(statement.expression))) functions.set('default', bare(statement.expression));
    if (ts.isVariableStatement(statement))
      for (const d of statement.declarationList.declarations) if (d.initializer && ts.isIdentifier(d.name)) functions.set(d.name.text, d.initializer);
  }
  /** @param {ts.Expression} raw @returns {boolean} */
  const isSystem = (raw) => {
    const node = bare(raw);
    if (isSystemLiteral(node)) return true;
    // { ...SYSTEM, ip }: та же константа с адресом запроса.
    if (ts.isObjectLiteralExpression(node)) return node.properties.some((p) => ts.isSpreadAssignment(p) && isSystem(p.expression));
    if (ts.isIdentifier(node)) return systemNames.has(node.text);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) return systemNames.has(node.expression.text);
    return false;
  };
  /** @type {Map<string, { opens: boolean; request: boolean; calls: Set<string>; line: number }>} */
  const facts = new Map();
  for (const [name, node] of functions) {
    const fact = { opens: false, request: false, calls: new Set(), line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 };
    /** @param {ts.Node} n */
    const visit = (n) => {
      if (ts.isParameter(n) && n.type) {
        const type = n.type.getText(source);
        const typed = ts.isTypeReferenceNode(n.type) || ts.isUnionTypeNode(n.type) || ts.isIndexedAccessTypeNode(n.type);
        if (REQUEST_TYPE.test(type) || (REQUEST_NAME.test(n.name.getText(source)) && typed && !/SystemActor/.test(type))) fact.request = true;
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const called = n.expression.text;
        if (OPEN.has(called) && n.arguments[0] && isSystem(n.arguments[0])) fact.opens = true;
        if (REQUEST_CALL.test(called)) fact.request = true;
        if (functions.has(called) && called !== name) fact.calls.add(called);
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    facts.set(name, fact);
  }
  // Функция того же файла без своего актора: её транзакция считается за вызвавшей.
  for (let changed = true; changed; ) {
    changed = false;
    for (const fact of facts.values()) {
      if (fact.opens) continue;
      if ([...fact.calls].some((called) => facts.get(called)?.opens && !facts.get(called)?.request)) changed = fact.opens = true;
    }
  }
  return [...facts].filter(([, f]) => f.opens && f.request).map(([name, f]) => ({ name, line: f.line })).sort((a, b) => a.line - b.line);
}

/** Область исключения: org одна организация, self строки самого человека, portal данные без организации, cross нужны
 * строки нескольких организаций. По ней составлен перечень для области в базе (план HDC2, 2.2). */
const SCOPES = new Set(['org', 'self', 'portal', 'cross']);
const REASON_MIN = 20;

/**
 * @param {{ path: string; name: string; line: number }[]} found
 * @param {Record<string, { scope: string; reason: string }>} allowed ключ: путь#функция
 * @returns {string[]}
 */
export function systemOnRequestViolations(found, allowed) {
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  for (const { path, name, line } of found) {
    const key = `${path}#${name}`;
    seen.add(key);
    const entry = Object.hasOwn(allowed, key) ? allowed[key] : undefined;
    if (!entry) out.push(`${path}:${line} system-on-request: функция ${name} получила человека и открывает системную транзакцию. Работайте под его актором, а если нельзя, добавьте исключение с областью и причиной в scripts/checks/system-on-request-allowed.json`);
    else if (!SCOPES.has(entry.scope)) out.push(`${key}: неизвестная область ${entry.scope}, есть org, self, portal, cross`);
    else if (!entry.reason || entry.reason.length < REASON_MIN) out.push(`${key}: напишите причину исключения`);
  }
  for (const key of Object.keys(allowed)) if (!seen.has(key)) out.push(`${key}: исключение больше не нужно, снимите его в scripts/checks/system-on-request-allowed.json`);
  return out;
}
