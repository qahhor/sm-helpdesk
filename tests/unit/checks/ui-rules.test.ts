import { expect, test } from 'vitest';
import { findUiRuleViolations } from '../../../scripts/checks/ui-rules.mjs';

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
