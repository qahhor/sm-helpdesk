// Кнопка отправки в рабочем месте сотрудника - только SubmitButton (аудит удобства 06.12.2026, Р-5; план UX8,
// решение 3). SubmitButton на время запроса заблокирован, сообщает aria-busy и не даёт второй отправки двойным
// нажатием; обычная кнопка этого не делает.
//
// Правило для файлов .tsx в src/app/[locale]/(agent) и src/ui/agent: элемент button, Button или input с атрибутом
// type="submit" - нарушение. Разовое исключение пометкой строкой выше: `{/* submit-plain: причина */}` или
// `// submit-plain: причина`. Пометка без причины и пометка, под которой нет обычной кнопки отправки, сами нарушения.

import ts from 'typescript';

const SCOPE = /^src\/(?:app\/\[locale\]\/\(agent\)|ui\/agent)\/.*\.tsx$/;
const TAGS = new Set(['button', 'Button', 'input']);
const MARKER = /submit-plain\b\s*:?(.*?)(?:\*\/\s*\}?)?\s*$/;

/** @param {string} path */
export const isSubmitButtonChecked = (path) => SCOPE.test(path);

/**
 * @param {string} path
 * @param {string} text
 * @returns {{ line: number; rule: string }[]}
 */
export function findPlainSubmitButtons(path, text) {
  if (!isSubmitButtonChecked(path)) return [];
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = text.split('\n');
  /** @type {{ line: number; rule: string }[]} */
  const found = [];
  /** @type {Set<number>} строки пометок, под которыми действительно обычная кнопка отправки (с нуля) */
  const usedMarkers = new Set();

  /** @param {number} index строка элемента (с нуля) */
  const markerAbove = (index) => {
    for (let i = index - 1; i >= 0; i--) {
      const line = lines[i] ?? '';
      if (line.trim() === '') continue;
      return MARKER.test(line) && line.includes('submit-plain') ? i : -1;
    }
    return -1;
  };

  /** @param {import('typescript').JsxOpeningElement | import('typescript').JsxSelfClosingElement} node */
  const check = (node) => {
    const tag = node.tagName.getText(source);
    if (!TAGS.has(tag)) return;
    const submit = node.attributes.properties.some(
      (p) => ts.isJsxAttribute(p) && p.name.getText(source) === 'type' && p.initializer && ts.isStringLiteral(p.initializer) && p.initializer.text === 'submit',
    );
    if (!submit) return;
    const index = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
    const marker = markerAbove(index);
    if (marker >= 0) {
      usedMarkers.add(marker);
      return;
    }
    found.push({ line: index + 1, rule: `submit-button: <${tag} type="submit"> в рабочем месте, используйте SubmitButton (src/ui/components/SubmitButton.tsx) или пометку submit-plain с причиной` });
  };

  /** @param {import('typescript').Node} node */
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) check(node);
    ts.forEachChild(node, visit);
  };
  visit(source);

  lines.forEach((line, i) => {
    if (!line.includes('submit-plain')) return;
    const reason = (MARKER.exec(line)?.[1] ?? '').trim();
    if (!reason) found.push({ line: i + 1, rule: 'submit-button: пометка submit-plain без причины' });
    else if (!usedMarkers.has(i)) found.push({ line: i + 1, rule: 'submit-button: пометка submit-plain больше не нужна, под ней нет обычной кнопки отправки' });
  });
  return found.sort((a, b) => a.line - b.line);
}
