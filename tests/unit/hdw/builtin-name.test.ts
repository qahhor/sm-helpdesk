import { expect, test } from 'vitest';
import { BUILTIN_CODES, BUILTIN_RULES, shippedBuiltinCode } from '@/modules/hdw/builtin';

// Название предустановленного правила на языке страницы (HDW1, У9): пока администратор его не переименовал, страница
// показывает перевод по коду правила; своё название администратора показывается как есть.

test('название, равное поставочному, даёт код для перевода', () => {
  for (const code of BUILTIN_CODES) expect(shippedBuiltinCode({ pcode: code, name: BUILTIN_RULES[code].name })).toBe(code);
});

test('переименованное, обычное и неизвестное правило перевода не получают', () => {
  expect(shippedBuiltinCode({ pcode: 'p1_oncall', name: 'P1: звонок дежурному' })).toBeNull();
  expect(shippedBuiltinCode({ pcode: null, name: BUILTIN_RULES.p1_oncall.name })).toBeNull();
  expect(shippedBuiltinCode({ pcode: 'future_rule', name: 'Правило будущей версии' })).toBeNull();
});
