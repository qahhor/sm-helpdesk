import { existsSync } from 'node:fs';
import { expect, test } from 'vitest';
import { applyUiAllowed, mergeUiAllowed, UI_ALLOWED_BEFORE_D13, UI_ALLOWED_HDA2_D2, UI_ALLOWED_HDK_E } from '../../../scripts/checks/ui-rules-allowed.mjs';

// Белый список правил оформления (план HDK1, Д13): старые нарушения посчитаны по файлу и правилу.
const v = (path: string, line: number, rule: string) => ({ path, line, rule });

test('нарушения в пределах разрешённого числа снимаются', () => {
  const allowed = { 'src/a.css': { 'css-px': 2 } };
  const { kept, stale } = applyUiAllowed([v('src/a.css', 1, 'css-px'), v('src/a.css', 5, 'css-px'), v('src/b.css', 1, 'css-px')], allowed);
  expect(kept).toEqual([v('src/b.css', 1, 'css-px')]);
  expect(stale).toEqual([]);
});

test('нарушений больше разрешённого: показываются все строки этого правила в файле', () => {
  const allowed = { 'src/a.css': { 'css-px': 1 } };
  const found = [v('src/a.css', 1, 'css-px'), v('src/a.css', 2, 'css-px'), v('src/a.css', 3, 'css-z-index')];
  const { kept } = applyUiAllowed(found, allowed);
  expect(kept.map((x) => x.line)).toEqual([1, 2, 3]);
  expect(kept[0].rule).toMatch(/^css-px .*разрешено 1, найдено 2/);
});

test('нарушений стало меньше: запись устарела и требует уменьшить число', () => {
  const allowed = { 'src/a.css': { 'css-px': 3, 'css-z-index': 1 } };
  const { kept, stale } = applyUiAllowed([v('src/a.css', 1, 'css-px')], allowed);
  expect(kept).toEqual([]);
  expect(stale).toEqual([
    'src/a.css css-px: разрешено 3, найдено 1, уменьшите число в scripts/checks/ui-rules-allowed.mjs',
    'src/a.css css-z-index: разрешено 1, найдено 0, уменьшите число в scripts/checks/ui-rules-allowed.mjs',
  ]);
});

test('файлы белых списков существуют, группы не пересекаются', () => {
  for (const path of [...Object.keys(UI_ALLOWED_BEFORE_D13), ...Object.keys(UI_ALLOWED_HDK_E)]) expect(existsSync(path), path).toBe(true);
  for (const path of Object.keys(UI_ALLOWED_HDK_E)) expect(Object.hasOwn(UI_ALLOWED_BEFORE_D13, path), path).toBe(false);
});

// Заголовки в путях модуля hdk переведены на SectionTitle (план HDK1, Д1): белого списка heading-size там нет.
test('в путях модуля hdk нет белого списка heading-size', () => {
  const hdk = /^src\/(?:ui\/(?:kb|reader|widget)\/|app\/\[locale\]\/\((?:agent)\)\/agent\/(?:kb|solutions)\/|app\/\[locale\]\/\(portal\)\/help\/|app\/\[locale\]\/\(public\)\/kb\/)/;
  for (const [path, rules] of Object.entries({ ...UI_ALLOWED_BEFORE_D13, ...UI_ALLOWED_HDK_E }))
    if (hdk.test(path)) expect(Object.hasOwn(rules, 'heading-size'), path).toBe(false);
});

// HDA2, Д2: голые ячейки разрешены только вне экранов модуля hda; один файл может быть в двух группах.
test('белый список raw-td: файлы есть, экранов модуля hda в нём нет, группы сливаются по файлу', () => {
  for (const path of Object.keys(UI_ALLOWED_HDA2_D2)) expect(existsSync(path), path).toBe(true);
  const hda = /\/agent\/(?:ai-review|code-knowledge|candidates|digests|settings\/(?:ai|agents)|metrics\/ai\/|metrics\/AiStaffBlock)/;
  expect(Object.keys(UI_ALLOWED_HDA2_D2).filter((path) => hda.test(path))).toEqual([]);
  expect(mergeUiAllowed({ 'a.tsx': { 'heading-size': 2 } }, { 'a.tsx': { 'raw-td': 5 } })).toEqual({ 'a.tsx': { 'heading-size': 2, 'raw-td': 5 } });
});
