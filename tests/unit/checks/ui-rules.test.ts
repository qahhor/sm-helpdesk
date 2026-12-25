import { expect, test } from 'vitest';
import { findUiRuleViolations, findWidgetTokenDrift } from '../../../scripts/checks/ui-rules.mjs';

test.each([
  ['<p className="text-[#027CAA]" />', 'raw-color'],
  ['const c = "#fff";', 'raw-color'],
  ['const c = "rgb(2 124 170)";', 'raw-color'],
  ['const c = "oklch(0.6 0.1 230)";', 'raw-color'],
  ['<p className="h-[52px]" />', 'arbitrary-size'],
  ['<p className="text-[0.9em]" />', 'arbitrary-size'],
  ['<p className="ml-4 text-left" />', 'physical-direction'],
  ['<p className="md:pr-2" />', 'physical-direction'],
  ['<p className="-ml-1" />', 'physical-direction'],
  ['<p className="rounded-tl-lg" />', 'physical-direction'],
  ['<p className="border-l" />', 'physical-direction'],
  ['<p className="bg-[var(--sm-pri)]" />', 'layer1-token'],
])('находит %s', (text, rule) => {
  expect(findUiRuleViolations('src/ui/x.tsx', text).map((v) => v.rule)).toContain(rule);
});

test('логические классы и токены проходят', () => {
  expect(
    findUiRuleViolations('src/ui/x.tsx', '<p className="ms-4 text-start bg-primary h-control border-s rounded-s-control" />'),
  ).toEqual([]);
});

test('якорь, код символа и слова со слогом left не считаются нарушением', () => {
  const text = '<a href="/docs#install">x</a>\nconst s = "&#8212;";\nconst cls = "justify-items-left-x border-line";';
  expect(findUiRuleViolations('src/ui/x.tsx', text)).toEqual([]);
});

test('токены слоя 1 разрешены только в файле токенов', () => {
  expect(findUiRuleViolations('src/ui/tokens.css', ':root { --sm-pri: #027CAA; }')).toEqual([]);
  expect(findUiRuleViolations('src/app/globals.css', 'a { color: var(--sm-pri); }').map((v) => v.rule)).toEqual([
    'layer1-token',
  ]);
});

test('цвет в таблице стилей вне файла токенов запрещён', () => {
  expect(findUiRuleViolations('src/app/globals.css', 'a { color: #027CAA; }').map((v) => v.rule)).toEqual([
    'raw-color',
  ]);
});

test.each([
  ['<p className="bg-red-500 text-white" />', 'raw-color'],
  ['<p className="text-[red]" />', 'raw-color'],
  ['<p className="max-h-[85dvh]" />', 'arbitrary-size'],
  ['<p className="w-[50%]" />', 'arbitrary-size'],
  ['<p className="p-[2px_4px]" />', 'arbitrary-size'],
  ['<p className="[height:52px]" />', 'arbitrary-size'],
  ['<p className="shadow-md rounded-sm" />', 'default-scale'],
])('обход токенов находится: %s (ревью I5)', (text, rule) => {
  expect(findUiRuleViolations('src/ui/x.tsx', text).map((v) => v.rule)).toContain(rule);
});

test('классы токенов и состояния Radix не считаются обходом', () => {
  const text =
    '<p className="bg-label-green-bg text-success shadow-card rounded-control max-h-sheet grid-cols-[auto_1fr] data-[state=open]:bg-accent" />';
  expect(findUiRuleViolations('src/ui/x.tsx', text)).toEqual([]);
});

// Шкала заголовков (план U1, решение 7; решение 0298): крупный текст в экранах только через PageTitle и SectionTitle.
test.each([
  ['src/app/[locale]/(portal)/page.tsx', '<h1 className="text-2xl font-bold">x</h1>'],
  ['src/app/[locale]/(agent)/agent/x/Block.tsx', '<h2 className="text-xl">x</h2>'],
  ['src/ui/widget/View.tsx', '<h1 className="laptop:text-3xl">x</h1>'],
])('крупный размер текста в экране %s не проходит', (path, text) => {
  expect(findUiRuleViolations(path, text).map((v) => v.rule)).toEqual(['heading-size']);
});

test('компоненты шкалы, токены шкалы и обычные размеры текста проходят', () => {
  expect(findUiRuleViolations('src/ui/components/typography.tsx', '<h1 className="text-2xl" />')).toEqual([]);
  expect(findUiRuleViolations('src/app/x/page.tsx', '<p className="text-sm text-lg text-page-title text-figure text-xl-foo" />')).toEqual([]);
  // Вне экранов (модули, письма) правило не действует.
  expect(findUiRuleViolations('src/modules/hdn/mail/x.tsx', '<h1 className="text-2xl" />')).toEqual([]);
});

// Таблицы стилей (план HDK1, Д13): числа в px, длительности, z-index числом и физические стороны мимо токенов.
const cssRules = (text: string, path = 'src/ui/doc/x.css') => findUiRuleViolations(path, text).map((v) => v.rule);

test.each([
  ['a { width: 400px; }', 'css-px'],
  ['a { top: -2px; }', 'css-px'],
  ['a { outline: 2px solid var(--color-ring); }', 'css-px'],
  ['@media (min-width: 600px) { a { color: inherit } }', 'css-px'],
  ['a { animation: spin .46s linear infinite; }', 'css-duration'],
  ['a { transition: opacity 200ms ease; }', 'css-duration'],
  ['a { animation: x var(--d, 1.5s) both; }', 'css-duration'],
  ['a { z-index: 2; }', 'css-z-index'],
  ['a{z-index:-1}', 'css-z-index'],
  ['a { margin-left: calc(var(--h) * -1); }', 'css-physical'],
  ['a { padding-right: var(--spacing); }', 'css-physical'],
  ['a { border-left: 1px solid var(--color-border); }', 'css-physical'],
  ['a { border-right-color: var(--color-border); }', 'css-physical'],
  ['a { border-top-left-radius: var(--radius-card); }', 'css-physical'],
  ['a{position:absolute;left:0;top:0}', 'css-physical'],
  ['  right: var(--spacing);', 'css-physical'],
  ['a { text-align: right; }', 'css-physical'],
  ['a { padding: var(--a) var(--b) var(--a) var(--c); }', 'css-physical'],
])('в таблице стилей находится %s', (text, rule) => {
  expect(cssRules(text)).toContain(rule);
});

test.each([
  ['a { margin: 0; padding: 0px; border: 1px solid var(--color-border); }'],
  ['a { border-inline-start: 1px solid var(--color-border); inset-inline-end: 0; }'],
  ['a { padding: calc(var(--spacing) * 3); margin-inline: var(--a) var(--b); }'],
  ['a { padding: var(--a) var(--b) var(--a) var(--b); }'],
  ['a { animation: var(--animate-pop-in); z-index: var(--z-overlay); }'],
  ['a { text-align: start; float: inline-start; }'],
  ['@keyframes x { 0% { opacity: 0 } 50.5% { opacity: 1 } }'],
  ['/* ширина 400px и отступ margin-left в комментарии */'],
  ['/* многострочный\n   комментарий: z-index: 2; left: 0;\n*/ a { color: inherit }'],
  ['.text-left-x, .is-right { color: inherit }'],
])('в таблице стилей проходит %s', (text) => {
  expect(cssRules(text)).toEqual([]);
});

test('слой токенов и docs/design не проверяются', () => {
  expect(cssRules('a { width: 400px; z-index: 2; left: 0; }', 'src/ui/tokens.css')).toEqual([]);
  expect(cssRules('$w: 400px; a { left: 0; }', 'docs/design/smartup-tokens.scss')).toEqual([]);
});

test('правила таблиц стилей не действуют на классы Tailwind в .tsx', () => {
  expect(findUiRuleViolations('src/ui/x.tsx', 'const s = "width: 400px; z-index: 2; animation: x 1s";')).toEqual([]);
});

// Загрузчик виджета на чужой странице (план HDK1, Д13): px и z-index разрешены, физические стороны нет.
test('в загрузчике виджета px и z-index проходят, физические стороны нет', () => {
  const ok = "'.btn{position:fixed;inset-block-end:16px;inset-inline-end:16px;z-index:2147483000;padding:0 16px;width:400px}',";
  expect(findUiRuleViolations('src/widget/loader.js', ok)).toEqual([]);
  expect(findUiRuleViolations('src/widget/loader.js', "'.peek-open{padding:12px 4px 12px 16px}',").map((v) => v.rule)).toEqual(['css-physical']);
  expect(findUiRuleViolations('src/widget/loader.js', "'.a{margin-left:8px}',").map((v) => v.rule)).toEqual(['css-physical']);
  // Комментарий исходника не проверяется.
  expect(findUiRuleViolations('src/widget/loader.js', '// раньше был margin-left:8px')).toEqual([]);
});

const TOKENS = [
  '@theme {',
  '  --shadow-card: 0 8px 24px var(--sm-shadow);',
  '  --animate-pop-in: pop-in 0.2s cubic-bezier(0.2, 0.8, 0.2, 1) both;',
  '}',
].join('\n');

test.each([
  ["'.btn{box-shadow:0 8px 24px var(--shadow)}',"],
  ["'.panel:not([hidden]){animation:hub-in .2s cubic-bezier(.2,.8,.2,1)}',"],
  ["'.panel:not([hidden]){animation:hub-in 200ms cubic-bezier(0.2, 0.8, 0.2, 1)}',"],
  ["'@media (prefers-reduced-motion:reduce){.panel:not([hidden]){animation:none}}',"],
  ["'.a{box-shadow:none}',"],
])('тень и движение загрузчика совпадают с токенами: %s', (text) => {
  expect(findWidgetTokenDrift('src/widget/loader.js', text, TOKENS)).toEqual([]);
});

test.each([
  ["'.btn{box-shadow:0 4px 12px var(--shadow)}',", 'widget-shadow'],
  ["'.a{animation:hub-in .3s cubic-bezier(.2,.8,.2,1)}',", 'widget-motion'],
  ["'.a{animation:hub-in .2s ease-in-out}',", 'widget-motion'],
  ["'.a{transition:opacity 150ms}',", 'widget-motion'],
])('расхождение загрузчика с токенами находится: %s', (text, rule) => {
  expect(findWidgetTokenDrift('src/widget/loader.js', text, TOKENS).map((v) => v.rule)).toEqual([rule]);
});

test('сверка с токенами только для src/widget/*.js и падает без токенов в tokens.css', () => {
  expect(findWidgetTokenDrift('src/ui/x.tsx', "'.a{box-shadow:0 1px 2px red}'", TOKENS)).toEqual([]);
  expect(() => findWidgetTokenDrift('src/widget/loader.js', '', '@theme {\n}')).toThrow(/--shadow-card/);
});

// Заголовки h1-h3 с размером text-lg и крупнее мимо SectionTitle и PageTitle (план HDK1, Д1; решение 0298).
test.each([
  ['src/app/[locale]/(agent)/agent/kb/tasks/page.tsx', '<h2 id="tasks-title" className="text-lg font-semibold">x</h2>'],
  ['src/ui/reader/Comments.tsx', '<h3 className="flex items-baseline gap-2 text-lg font-semibold">x</h3>'],
  ['src/app/x/page.tsx', '<h1 className="md:text-lg">x</h1>'],
  ['src/app/x/page.tsx', '<h2 className="text-xl font-semibold">x</h2>'],
  ['src/app/x/page.tsx', '<h2\n  id="x"\n  className="text-lg font-semibold"\n>\n  x\n</h2>'],
])('заголовок с размером text-lg и крупнее в экране %s не проходит', (path, text) => {
  expect(findUiRuleViolations(path, text)).toEqual([{ line: 1, rule: 'heading-size' }]);
});

test('text-lg вне заголовков h1-h3, заголовки через SectionTitle и общие компоненты проходят', () => {
  const text = [
    '<p className="text-lg font-semibold">x</p>',
    '<header className="text-lg">x</header>',
    '<h4 className="text-lg">x</h4>',
    '<SectionTitle id="space-levels">x</SectionTitle>',
    '<h2 className="text-section-title">x</h2>',
  ].join('\n');
  expect(findUiRuleViolations('src/app/x/page.tsx', text)).toEqual([]);
  expect(findUiRuleViolations('src/ui/components/Form.tsx', '<h2 className="text-lg">x</h2>')).toEqual([]);
});

// Слои только токенами (HDK1 часть Е): класс z-<число> в коде не пишется, слой берётся из --z-index-* слоя 3.
test.each([
  ['<div className="fixed inset-0 z-50" />'],
  ['<div className="max-laptop:sticky max-laptop:z-10" />'],
  ['<div className="focus-visible:z-20" />'],
  ['<div className="-z-10" />'],
  ['<div className="z-[60]" />'],
])('класс слоя числом находится: %s', (text) => {
  expect(findUiRuleViolations('src/ui/x.tsx', text).map((v) => v.rule)).toContain('z-number');
});

test.each([
  ['<div className="z-popover z-sticky z-dropdown z-modal z-overlay" />'],
  ['<div className="focus-visible:z-raised-focus" />'],
  ['const s = "z-index: 2";'],
  ['const id = "a-z-10"; const key = "kb_z-1x";'],
])('токены слоя и похожие строки проходят: %s', (text) => {
  expect(findUiRuleViolations('src/ui/x.tsx', text).map((v) => v.rule)).not.toContain('z-number');
});

// Одна идиома карточки в экранах модуля знаний (HDK1 Д3): карточка через Card, не рамкой border-border.
const KB_CARD = '<li className="flex gap-2 rounded-card border border-border bg-card p-3">';
test('карточка рамкой в экранах модуля знаний находится', () => {
  for (const path of [
    'src/ui/widget/x.tsx',
    'src/ui/reader/x.tsx',
    'src/ui/kb/x.tsx',
    'src/app/[locale]/(agent)/agent/kb/x/page.tsx',
    'src/app/[locale]/(agent)/agent/solutions/[number]/x.tsx',
  ])
    expect(findUiRuleViolations(path, KB_CARD).map((v) => v.rule), path).toContain('card-idiom');
});

test('у полей, полос и всплывающих панелей правило карточки молчит', () => {
  for (const text of [
    '<Card asChild><li className="flex gap-2 p-3">',
    '<div className="rounded-control border border-border bg-popover p-1">',
    '<div className="border-t border-border bg-card p-3">',
    '<section className="rounded-card border border-transparent dark:border-current p-4">',
    '<input className="rounded-control border border-input bg-card px-3" />',
  ])
    expect(findUiRuleViolations('src/ui/widget/x.tsx', text).map((v) => v.rule), text).not.toContain('card-idiom');
});

// HDA2, Д2: ячейка таблицы в экранах сотрудника только компонентом Td.
test('голая ячейка <td в экранах сотрудника находится, Td и шапка строки проходят', () => {
  const agent = 'src/app/[locale]/(agent)/agent/ai-review/page.tsx';
  expect(findUiRuleViolations(agent, '<td className="px-3 py-2">x</td>').map((v) => v.rule)).toContain('raw-td');
  for (const text of ['<Td className="tabular-nums">x</Td>', '<th scope="row">x</th>', '<thead>', 'const td = 1;'])
    expect(findUiRuleViolations(agent, text).map((v) => v.rule), text).not.toContain('raw-td');
  expect(findUiRuleViolations('src/app/[locale]/(portal)/org/page.tsx', '<td>x</td>').map((v) => v.rule)).not.toContain('raw-td');
});

// HDA2, Д6: в файлах Теза размер и наименьшая высота только токенами.
test('размер числом в файлах Теза находится, токены проходят', () => {
  const tez = 'src/ui/components/TezTip.tsx';
  for (const text of ['<span className="inline-flex size-11 rounded-chip" />', '<a className="inline-flex min-h-11 items-center" />', '<i className="size-1.5" />', '<p className="laptop:min-h-14" />'])
    expect(findUiRuleViolations(tez, text).map((v) => v.rule), text).toContain('numeric-size');
  for (const text of ['<span className="size-tez-badge rounded-chip" />', '<a className="min-h-control" />', '<i className="size-tez-dot" />'])
    expect(findUiRuleViolations(tez, text).map((v) => v.rule), text).not.toContain('numeric-size');
  expect(findUiRuleViolations('src/ui/ticket/StatusLine.tsx', '<Clock className="size-5" />').map((v) => v.rule)).not.toContain('numeric-size');
});

// HDC2, У2 (лист требований к экрану, строки 2, 3 и 6): окно браузера, сырое поле поиска, голый заголовок таблицы.
test('окно подтверждения браузера находится в любом коде интерфейса', () => {
  const screen = 'src/app/[locale]/(agent)/agent/calls/CallCard.tsx';
  for (const text of ['if (!window.confirm(labels.wrong)) return;', 'window.alert(text);', 'const name = window.prompt(label);', 'globalThis.confirm(text)'])
    expect(findUiRuleViolations(screen, text).map((v) => v.rule), text).toContain('native-dialog');
  expect(findUiRuleViolations('src/ui/components/x.tsx', 'window.confirm(a)').map((v) => v.rule)).toContain('native-dialog');
  for (const text of ['<ConfirmDialog labels={labels} />', 'return confirm(request, key);', '// раньше был window.confirm(text)'])
    expect(findUiRuleViolations(screen, text).map((v) => v.rule), text).not.toContain('native-dialog');
});

test('поле поиска вне общих компонентов находится, общие компоненты проходят', () => {
  for (const path of ['src/app/[locale]/(agent)/agent/calls/page.tsx', 'src/app/[locale]/(portal)/ideas/page.tsx', 'src/ui/kb/SearchBox.tsx'])
    for (const text of ['<Input type="search" name="q" />', "  type={'search'}", "  type='search'"])
      expect(findUiRuleViolations(path, text).map((v) => v.rule), text).toContain('raw-search');
  expect(findUiRuleViolations('src/ui/components/SearchInput.tsx', '<Input type="search" />').map((v) => v.rule)).not.toContain('raw-search');
  for (const text of ['<SearchInput name="q" />', '<form role="search">', '<Input type="text" />'])
    expect(findUiRuleViolations('src/ui/kb/SearchBox.tsx', text).map((v) => v.rule), text).not.toContain('raw-search');
});

test('голый заголовок <th в экранах сотрудника находится, Th и RowTh проходят', () => {
  const agent = 'src/app/[locale]/(agent)/agent/metrics/nps/page.tsx';
  for (const text of ['<th scope="col">x</th>', '<th scope="row" className="px-3">x</th>', '<th'])
    expect(findUiRuleViolations(agent, text).map((v) => v.rule), text).toContain('raw-th');
  for (const text of ['<Th numeric>x</Th>', '<RowTh>x</RowTh>', '<thead>', '<THead>'])
    expect(findUiRuleViolations(agent, text).map((v) => v.rule), text).not.toContain('raw-th');
  expect(findUiRuleViolations('src/app/[locale]/(portal)/org/page.tsx', '<th>x</th>').map((v) => v.rule)).not.toContain('raw-th');
});

// HDC2, У3: движение уважает настройку "меньше движения", длительности из токенов; кольцо фокуса одной утилитой.
test('движение без motion-safe и длительность числом находятся', () => {
  const file = 'src/ui/components/x.tsx';
  for (const text of ['<i className="size-4 transition-transform group-open:rotate-180" />', '<i className="animate-pulse" />', '<i className="motion-safe:transition-colors duration-300" />', '<i className="delay-75" />', '<i className="ease-in-out" />'])
    expect(findUiRuleViolations(file, text).map((v) => v.rule), text).toContain('motion');
  for (const text of ['<i className="motion-safe:transition-transform" />', '<i className="motion-safe:animate-pulse" />', '<i className="motion-safe:transition-shadow duration-base ease-out-soft" />', '<i className="animate-none transition-none" />', "import './release-input';", 'const [pending, transition] = useTransition();'])
    expect(findUiRuleViolations(file, text).map((v) => v.rule), text).not.toContain('motion');
});

test('кольцо фокуса в общих компонентах только утилитой focus-ring', () => {
  const file = 'src/ui/components/x.tsx';
  for (const text of ['<a className="outline-none focus-visible:ring-2 focus-visible:ring-ring" />', '<a className="focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" />'])
    expect(findUiRuleViolations(file, text).map((v) => v.rule), text).toContain('focus-pair');
  for (const text of ['<a className="focus-ring" />', '<a className="focus-ring-inset" />', '<input className="focus-visible:ring-2 focus-visible:ring-ring/30" />'])
    expect(findUiRuleViolations(file, text).map((v) => v.rule), text).not.toContain('focus-pair');
  // В экранах пара остаётся до прохода экрана: правило сдерживает общие компоненты.
  expect(findUiRuleViolations('src/app/[locale]/(portal)/x.tsx', '<a className="focus-visible:ring-2 focus-visible:ring-ring" />').map((v) => v.rule)).not.toContain('focus-pair');
});

// Подзаголовки и карточки одного вида (решение 0674).
const rules = (path: string, text: string) => findUiRuleViolations(path, text).map((v) => v.rule);
const SCREEN = 'src/app/[locale]/(portal)/x/page.tsx';

test('подзаголовок экрана только через SectionTitle: жирный h2-h4 с классами вручную ловится, в том числе на нескольких строках', () => {
  for (const text of [
    '<h2 className="text-sm font-semibold">Состав</h2>',
    '<h3 className="font-medium text-muted-foreground">{t("x")}</h3>',
    "<h4 className={cn('font-bold', open && 'mt-2')}>x</h4>",
    '<h2\n  id="a"\n  onClick={() => go()}\n  className="flex gap-2 font-semibold"\n>\n  x\n</h2>',
  ])
    expect(rules(SCREEN, text), text).toEqual(['raw-heading']);
  expect(findUiRuleViolations(SCREEN, '<p>a</p>\n<h2\n  className="font-semibold"\n>x</h2>')).toEqual([{ line: 2, rule: 'raw-heading' }]);
});

test('подзаголовок: скрытый, без начертания, готовый компонент и общие компоненты проходят', () => {
  for (const text of [
    '<h2 className="sr-only font-semibold">Список</h2>',
    '<h2 className="text-sm">x</h2>',
    '<h2>x</h2><p className="font-semibold">y</p>',
    '<SectionTitle size="sub" className="flex items-center gap-2 font-semibold">x</SectionTitle>',
    '<CardTitle className="font-semibold">x</CardTitle>',
  ])
    expect(rules(SCREEN, text), text).toEqual([]);
  expect(rules('src/ui/components/x.tsx', '<h2 className="font-semibold">x</h2>')).toEqual([]);
  // Размер text-lg ловит прежнее правило: одно место, одно нарушение.
  expect(rules(SCREEN, '<h2 className="text-lg font-semibold">x</h2>')).toEqual(['heading-size']);
});

test('карточка на любом экране только через Card: контур тенью и рамкой', () => {
  for (const text of ['<li className="rounded-card bg-card p-4 shadow-hairline">', '<section className="rounded-card border border-border bg-card p-4">'])
    for (const path of [SCREEN, 'src/ui/ticket/x.tsx', 'src/ui/reader/x.tsx']) expect(rules(path, text), path + text).toEqual(['card-idiom']);
});

test('карточка: плашка, плавающее окно, пузырь чата, наведение и общие компоненты проходят', () => {
  for (const text of [
    '<Card asChild><li className="flex gap-2 p-3">',
    '<div className="rounded-card bg-card-soft p-3 shadow-hairline">',
    '<div className="rounded-card bg-selected p-3 shadow-hairline">',
    '<div className="rounded-card bg-card p-3 shadow-card">',
    '<div className="rounded-card border border-border bg-card p-3 shadow-card">',
    '<div className="rounded-card rounded-ss-none bg-card p-3 shadow-hairline">',
    '<div className="rounded-card rounded-es-bubble-tail border border-border bg-card p-3">',
    '<a className="rounded-card p-3 shadow-hairline hover:bg-card">',
  ])
    expect(rules('src/ui/ticket/x.tsx', text), text).toEqual([]);
  expect(rules('src/ui/components/card.tsx', "'rounded-card bg-card shadow-hairline'")).toEqual([]);
});
