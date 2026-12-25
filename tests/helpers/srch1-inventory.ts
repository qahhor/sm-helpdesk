import ts from 'typescript';

// Сверяем места в исходном TSX, включая ветки, которые не появятся при обычном открытии URL.
// Форма в диалоге учитывается в обеих группах. Перенос строки в файле роли не играет.
export function inventory(inputs: Array<[string, string]>) {
  const slots: string[] = [];
  const controls = new Map<string, string[]>();
  for (const [file, text] of inputs) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const boundaries = new Map<ts.Node, string>();
    const counters = new Map<string, number>();
    function record(node: ts.Node, tag: string, name: string) {
      let component = '';
      let boundary = '';
      for (let cur: ts.Node | undefined = node.parent; cur; cur = cur.parent) {
        boundary ||= boundaries.get(cur) ?? '';
        if (ts.isFunctionDeclaration(cur) && cur.name) {
          component = cur.name.getText(source);
          break;
        }
        if (ts.isVariableDeclaration(cur) && cur.initializer && ts.isArrowFunction(cur.initializer)) {
          component = cur.name.getText(source);
          break;
        }
      }
      const key = '| [' + (component || file.split('/').at(-1)) + '](<../../' + file + '>) | ' + (boundary || 'в компоненте');
      const current = controls.get(key) ?? [];
      current.push(tag + '(' + (name || 'без имени').replaceAll('|', '&#124;').replace(/\s+/g, ' ') + ')');
      controls.set(key, current);
    }
    function visit(node: ts.Node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(source);
        const attribute = (key: string) => node.attributes.properties.find((p): p is ts.JsxAttribute =>
          ts.isJsxAttribute(p) && p.name.getText(source) === key)?.initializer;
        const attr = (key: string) => {
          const value = attribute(key);
          return value && ts.isStringLiteral(value) ? value.text : undefined;
        };
        const kind = ['form', 'Form', 'FilterBar', 'SettingsForm'].includes(tag) ? 'Форма'
          : tag === 'ConfirmDialog' ? 'Подтверждение' : tag === 'SheetContent' ? 'Панель'
          : ['DialogContent', 'dialog', 'AlertDialogContent'].includes(tag) || /^(alert)?dialog$/.test(attr('role') ?? '') ? 'Диалог' : '';
        if (kind) slots.push(kind + ' ' + file);
        const boundary = kind || (['KeptForm', 'ReviewForm'].includes(tag) ? tag : '');
        if (boundary) {
          const index = (counters.get(boundary) ?? 0) + 1;
          counters.set(boundary, index);
          if (ts.isJsxOpeningElement(node)) boundaries.set(node.parent, boundary + ' ' + index);
        }
        const name = attr('name') ?? attribute('name')?.getText(source) ?? attr('id') ?? attribute('id')?.getText(source) ?? '';
        if (['select', 'Select', 'Choice', 'AutoSaveSelect', 'FilterSelect'].includes(tag) && file !== 'src/ui/components/select.tsx') {
          record(node, tag, name);
        } else if (['input', 'Input'].includes(tag) && attr('type') !== 'hidden' &&
          (attr('type') === 'search' || ['searchbox', 'combobox'].includes(attr('role') ?? '') ||
           attr('aria-autocomplete') === 'list' || ['find', 'q', 'search'].includes(attr('name') ?? ''))) {
          record(node, tag, name);
        } else if (['DirectorySearch', 'SearchField', 'SearchInput', 'FilterBar', 'SearchBox', 'FindInView', 'OrganizationChoices', 'TaskRecipient', 'Participant',
          'Suggestions', 'ReleaseSuggestions', 'SimilarIdeas', 'OrgPick', 'MultiPick', 'ActionRows'].includes(tag) ||
          (tag.endsWith('Picker') && tag !== 'FilePicker')) {
          record(node, tag, name);
        }
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['picker', 'choice', 'select'].includes(node.expression.text)) {
        const field = node.arguments[node.expression.text === 'select' ? 1 : 0];
        if (field && ts.isStringLiteral(field)) record(node, 'вызов ' + node.expression.text, field.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return { slots, controls };
}

export function controlRows(controls: Map<string, string[]>) {
  return [...controls].map(([key, names]) => key + ' | ' + names.join(', ') + ' |');
}
