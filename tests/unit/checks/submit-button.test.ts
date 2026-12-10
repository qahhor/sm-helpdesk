import { expect, test } from 'vitest';
import { findPlainSubmitButtons, isSubmitButtonChecked } from '../../../scripts/checks/submit-button.mjs';

// Кнопка отправки в рабочем месте сотрудника - только SubmitButton (аудит удобства 06.12.2026, Р-5; план UX8,
// решение 3). Обычная кнопка не блокируется на время запроса и пропускает двойную отправку.

const path = 'src/app/[locale]/(agent)/agent/x/Form.tsx';
const lines = (text: string, file = path) => findPlainSubmitButtons(file, text).map((v) => v.line);

test('проверяются только файлы рабочего места сотрудника', () => {
  expect(isSubmitButtonChecked('src/app/[locale]/(agent)/agent/queues/page.tsx')).toBe(true);
  expect(isSubmitButtonChecked('src/ui/agent/CommandPalette.tsx')).toBe(true);
  expect(isSubmitButtonChecked('src/app/[locale]/(portal)/tickets/new/NewTicketForm.tsx')).toBe(false);
  expect(isSubmitButtonChecked('src/app/[locale]/(agent)/agent/queues/actions.ts')).toBe(false);
  expect(lines('<button type="submit">x</button>', 'src/ui/components/Form.tsx')).toEqual([]);
});

test('button, Button и input с type="submit" - нарушение с номером строки', () => {
  const text = ['export function F() {', '  return (', '    <form>', '      <Button type="submit">Сохранить</Button>', '      <button type="submit" />', '      <input type="submit" value="x" />', '    </form>', '  );', '}'].join('\n');
  const found = findPlainSubmitButtons(path, text);
  expect(found.map((v) => v.line)).toEqual([4, 5, 6]);
  expect(found[0]?.rule).toMatch(/SubmitButton/);
});

test('SubmitButton и кнопки другого типа нарушением не считаются', () => {
  const text = ['<form>', '  <SubmitButton>Сохранить</SubmitButton>', '  <Button type="button">Отмена</Button>', '  <button>Без типа</button>', '</form>'].join('\n');
  expect(lines(text)).toEqual([]);
});

test('пометка с причиной строкой выше снимает нарушение, в JSX и обычным комментарием', () => {
  const text = [
    '<form>',
    '  {/* submit-plain: кнопка внутри диалога подтверждения, блокировку держит диалог */}',
    '  <Button type="submit">Да</Button>',
    '  // submit-plain: форма без серверного действия',
    '  <button type="submit">Найти</button>',
    '</form>',
  ].join('\n');
  expect(lines(text)).toEqual([]);
});

test('пометка без причины и пометка без кнопки под ней - нарушения', () => {
  const noReason = ['<form>', '  {/* submit-plain */}', '  <Button type="submit">Да</Button>', '</form>'].join('\n');
  expect(findPlainSubmitButtons(path, noReason).map((v) => [v.line, v.rule.includes('без причины')])).toEqual([[2, true]]);
  const stale = ['<form>', '  {/* submit-plain: была обычная кнопка */}', '  <SubmitButton>Да</SubmitButton>', '</form>'].join('\n');
  expect(findPlainSubmitButtons(path, stale).map((v) => [v.line, v.rule.includes('больше не нужна')])).toEqual([[2, true]]);
});
