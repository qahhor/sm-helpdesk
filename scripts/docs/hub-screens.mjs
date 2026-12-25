// Реестр интерфейсов UX9. Запуск из корня проекта, без базы и внешних сервисов.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import ts from 'typescript';

const read = (file) => readFileSync(file, 'utf8');
const files = new Set(readdirSync('src', { recursive: true })
  .filter((name) => /(?<!\.d)\.tsx?$/.test(name))
  .map((name) => 'src/' + name.replaceAll('\\', '/')).sort());
const known = new Map();
for (const row of read('docs/plans/UX9-report.md').split('\n')) {
  if (!row.startsWith('| p')) continue;
  const [, code, file, task, role] = row.split('|').map((cell) => cell.trim().replaceAll('`', ''));
  if (/^p\d+$/.test(code)) known.set(file, { code, task, role });
}

// Маршруты, добавленные после исходного обхода UX9. Коды нужны в плане и не зависят от сортировки файлов.
for (const [code, route, task, role] of [
  ['p160', '(agent)/agent/client-care/prevention', 'Настроить предупреждения об оттоке', 'Руководитель'],
  ['p161', '(agent)/agent/client-care/preview', 'Проверить результаты пробного расчёта', 'Руководитель'],
  ['p162', '(agent)/agent/client-care/report', 'Разобрать уходы и продления за месяц', 'Руководитель'],
  ['p163', '(agent)/agent/contacts', 'Найти контакт и выполнить обзвон', 'Сотрудник'],
  ['p164', '(agent)/agent/metrics/api', 'Проверить показатели документации API', 'Руководитель'],
  ['p165', '(agent)/agent/metrics/documents', 'Оценить работу справки', 'Руководитель'],
  ['p166', '(agent)/agent/metrics/releases', 'Оценить публикации релизов', 'Руководитель'],
  ['p167', '(agent)/agent/queues/shift', 'Проверить очередь смены', 'Сотрудник'],
  ['p168', '(dev)/games', 'Открыть игры', 'Разработка'],
  // Добавлены 25.12.2026 (HDK3, HDC2, HDR2).
  ['p169', '(agent)/agent/kb/read', 'Найти статью в базе знаний сотрудников', 'Сотрудник'],
  ['p170', '(agent)/agent/kb/read/a/[ref]', 'Прочитать статью', 'Сотрудник'],
  ['p171', '(agent)/agent/kb/read/b/[code]', 'Просмотреть одну базу', 'Сотрудник'],
  ['p172', '(agent)/agent/kb/read/s/[ref]', 'Просмотреть раздел базы', 'Сотрудник'],
  ['p173', '(agent)/agent/kb/read/search', 'Найти статью по тексту', 'Сотрудник'],
  ['p174', '(agent)/agent/kb/read/releases', 'Просмотреть релизы', 'Сотрудник'],
  ['p175', '(agent)/agent/kb/read/releases/[version]', 'Прочитать релиз', 'Сотрудник'],
  ['p176', '(agent)/agent/kb/report', 'Оценить показатели статей', 'Сотрудник'],
  ['p177', '(agent)/agent/kb/spaces/new', 'Создать базу знаний', 'Админ'],
  ['p178', '(agent)/agent/kb/spaces/[code]/api', 'Загрузить и опубликовать документацию API', 'Админ'],
  ['p179', '(agent)/agent/kb/tags', 'Управлять тегами статей', 'Админ'],
  ['p180', '(agent)/agent/kb/redirects', 'Управлять прежними адресами справки', 'Админ'],
  ['p181', '(agent)/agent/settings/functions', 'Включить и выключить функции', 'Админ'],
  ['p182', '(agent)/agent/settings/system', 'Проверить состояние системы', 'Админ'],
  ['p183', '(agent)/agent/settings/modules', 'Управлять модулями продукта', 'Админ'],
  ['p184', '(agent)/agent/settings/modules/new', 'Добавить модуль', 'Админ'],
  ['p185', '(agent)/agent/settings/modules/import', 'Загрузить модули из файла', 'Админ'],
  ['p186', '(agent)/agent/settings/modules/[moduleId]', 'Изменить модуль', 'Админ'],
]) known.set(route, { code, task, role });

const slots = [];
const graph = new Map();
function resolve(file, spec) {
  if (!spec.startsWith('.') && !spec.startsWith('@/')) return;
  const root = spec.startsWith('@/') ? 'src/' + spec.slice(2) : path.join(path.dirname(file), spec);
  return [root + '.tsx', root + '.ts', root + '/index.tsx', root + '/index.ts'].find((name) => files.has(name));
}

function owner(node, file) {
  for (let n = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n) || ts.isMethodDeclaration(n)) && n.name && ts.isIdentifier(n.name)) return n.name.text;
  }
  return path.basename(file, '.tsx');
}

for (const file of files) {
  const text = read(file);
  const refs = new Set();
  graph.set(file, refs);
  // Учитываем ленивые импорты и переэкспорты. Не включаем типы в связи между страницами.
  const include = (spec) => {
    if (!spec || !ts.isStringLiteral(spec)) return;
    const target = resolve(file, spec.text);
    if (target) refs.add(target);
  };
  if (!file.endsWith('x') && !/export |import/.test(text)) continue;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) include(node.moduleSpecifier);
    if (ts.isExportDeclaration(node) && !node.isTypeOnly) include(node.moduleSpecifier);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) include(node.arguments[0]);
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      const attr = (name) => node.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(source) === name)?.initializer?.getText(source);
      const kind = ['form', 'Form', 'FilterBar', 'SettingsForm'].includes(tag) ? 'Форма'
        : tag === 'ConfirmDialog' ? 'Подтверждение'
        : tag === 'SheetContent' ? 'Панель'
        : ['DialogContent', 'dialog', 'AlertDialogContent'].includes(tag) || /^["'](alert)?dialog["']$/.test(attr('role')) ? 'Диалог' : '';
      if (kind) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        const action = attr('action') ?? attr('onSubmit') ?? attr('method') ?? attr('id') ?? attr('onConfirm');
        const hint = action && /^[\w.-]+$/.test(action.slice(1, -1)) ? action.slice(1, -1) : '';
        slots.push({ file, line, kind, hint, name: owner(node, file) });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

function reach(root) {
  const found = new Set([root]);
  for (const file of found) for (const dep of graph.get(file) ?? []) found.add(dep);
  return found;
}
const groups = {
  portal: 'Кабинет клиента',
  agent: 'Рабочее место сотрудника и руководителя',
  auth: 'Вход и доступ',
  public: 'Открытая часть',
  embed: 'Встроенный интерфейс',
  gate: 'Подготовка кабинета',
  dev: 'Разработка',
  other: 'Служебные страницы',
};
const pages = [];
let next = Math.max(0, ...Array.from(known.values(), (item) => Number(item.code.slice(1))));
for (const file of files) {
  if (!file.startsWith('src/app/') || !file.endsWith('/page.tsx')) continue;
  const key = path.dirname(file).replace(/^src\/app\/\[locale\]\/?/, '');
  const zone = key.match(/^\((\w+)\)/)?.[1] ?? 'other';
  if (!Object.hasOwn(groups, zone)) throw new Error('Добавьте в реестр группу ' + zone);
  const url = path.dirname(file).slice('src/app'.length).replace('[locale]', 'ru').replaceAll(/\/\([^/]+\)/g, '') || '/';
  const info = known.get(key) ?? { code: 'p' + ++next, task: /localizedTitle\('([^']+)'/.exec(read(file))?.[1] ?? key, role: 'Уточнить' };
  pages.push({ file, zone, url, ...info, refs: reach(file) });
}
const link = (name, file, line) => '[' + name + '](<../../' + file + (line ? '#L' + line : '') + '>)';
const out = [];
const add = (...lines) => out.push(...lines);
const forms = slots.filter((slot) => slot.kind === 'Форма');
add('# Smartup Hub. Экраны, формы и диалоги', '',
  '[Факт] По коду найдено ' + pages.length + ' страниц, ' + forms.length + ' мест с формами и ' + (slots.length - forms.length) + ' мест с диалогами, подтверждениями и панелями.',
  '', 'Пересборка из корня проекта командой `node scripts/docs/hub-screens.mjs`. Источник названий задач и кодов страниц - [UX9](../plans/UX9-report.md). [Порядок проработки](smartup-hub.md).', '',
  'В адресах указан русский язык. Параметры в скобках заменяются тестовыми значениями. Переадресации и служебные страницы включены. Роль обозначает сценарий просмотра, права проверяет сервер.', '',
  'Форма считается один раз на место в JSX, даже если повторяется в каждой строке. Диалог с формой попадает в оба раздела. Привязка к страницам идёт по импортам, включая отложенные. Условные ветки могут быть скрыты. Общие оболочки разбираются отдельно от страниц. Виджеты без элемента form, конечные точки API и состояния одной страницы не считаются отдельными формами.', '',
  '| Раздел | Страницы | Формы в файлах раздела |', '| --- | ---: | ---: |');
for (const [zone, title] of Object.entries(groups)) {
  add('| ' + title + ' | ' + pages.filter((p) => p.zone === zone).length + ' | ' + forms.filter((s) => s.file.includes('/(' + zone + ')/')).length + ' |');
}
add('| Общие компоненты вне групп маршрутов | 0 | ' + forms.filter((s) => !s.file.match(/\/\(\w+\)\//)).length + ' |');
for (const [zone, title] of Object.entries(groups)) {
  add('', '## ' + title, '', '| Код | Адрес | Задача | Роль | Формы по импортам |', '| --- | --- | --- | --- | ---: |');
  for (const page of pages.filter((p) => p.zone === zone)) {
    add('| ' + link(page.code, page.file) + ' | `' + page.url + '` | ' + page.task + ' | ' + page.role + ' | ' + forms.filter((slot) => page.refs.has(slot.file)).length + ' |');
  }
}
for (const [label, items] of [['Формы', forms], ['Диалоги, подтверждения и панели', slots.filter((s) => s.kind !== 'Форма')]]) {
  add('', '## ' + label, '', '| № | Вид | Компонент и строка | Действие или ключ | Страницы |', '| ---: | --- | --- | --- | --- |');
  for (const [i, s] of items.entries()) {
    const codes = pages.filter((p) => p.refs.has(s.file)).map((p) => p.code);
    const refs = codes.join(', ') || 'Оболочка или отдельный вызов';
    add('| ' + (i + 1) + ' | ' + s.kind + ' | ' + link(s.name + ' L' + s.line, s.file, s.line) + ' | ' + (s.hint ? '`' + s.hint + '`' : '') + ' | ' + refs + ' |');
  }
}
if (new Set(pages.map((p) => p.code)).size !== pages.length) throw new Error('Повтор кода страницы');
if (out.filter((line) => line.startsWith('| [p')).length !== pages.length) throw new Error('Пропущена страница');
writeFileSync('docs/design/hub-screens.md', out.join('\n') + '\n');
console.log(out[2]);
