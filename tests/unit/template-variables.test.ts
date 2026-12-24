import { expect, test } from 'vitest';
import { renderTemplate, TEMPLATE_VARIABLES, wrongVariable } from '@/lib/templates';
import { templateValuesOf } from '@/modules/hdt/template-values';

// Переменные в шаблоне ответа (FR-AG-06; план HDR2, 1.4, решение 0667): закрытый список, запасной текст, отказ на
// неизвестную. Значения приходят от клиента, поэтому ссылку или вторую подстановку они принести не могут.

const values = { client_name: 'Азиза', ticket_number: 'SUP-12', ticket_title: 'Не печатает накладная', staff_name: 'Камила', org_name: 'ACME' };
const fill = (ru: string, own: Partial<typeof values> = values) => renderTemplate({ body: { ru } }, 'ru', { client_name: '', ticket_number: '', ticket_title: '', staff_name: '', org_name: '', ...own }).text;

test('подставляются все переменные списка, пробелы внутри скобок не мешают', () => {
  expect(TEMPLATE_VARIABLES).toEqual(['client_name', 'ticket_number', 'ticket_title', 'staff_name', 'org_name']);
  expect(fill('Здравствуйте, {{client_name}}! {{ticket_number}} "{{ ticket_title }}" для {{org_name}} ведёт {{staff_name}}.')).toBe(
    'Здравствуйте, Азиза! SUP-12 "Не печатает накладная" для ACME ведёт Камила.',
  );
});

test('пустое значение: запасной текст, а без него переменная уходит вместе с запятой или пробелом перед ней', () => {
  expect(fill('Здравствуйте, {{client_name|коллега}}!', {})).toBe('Здравствуйте, коллега!');
  expect(fill('Здравствуйте, {{client_name}}!', {})).toBe('Здравствуйте!');
  expect(fill('Обращение {{ticket_title}} принято.', {})).toBe('Обращение принято.');
  expect(fill('Здравствуйте, {{client_name|коллега}}!')).toBe('Здравствуйте, Азиза!');
});

test('подстановка идёт один раз: переменная внутри значения остаётся текстом', () => {
  expect(fill('{{ticket_title}}', { ticket_title: '{{staff_name}}', staff_name: 'Камила' })).toBe('{{staff_name}}');
});

test('без значений текст шаблона не меняется, как в списке настроек', () => {
  expect(renderTemplate({ body: { ru: 'Здравствуйте, {{client_name}}!' } }, 'uz')).toEqual({ text: 'Здравствуйте, {{client_name}}!', fallback: true });
});

test('неизвестная, пустая и незакрытая переменная названы, одиночные скобки допустимы', () => {
  expect(wrongVariable('Привет, {{client_nam}}!')).toBe('{{client_nam}}');
  expect(wrongVariable('Привет, {{}}!')).toBe('{{}}');
  expect(wrongVariable('Привет, {{client_name !')).toBe('{{client_name !');
  expect(wrongVariable('Привет, {{client_name|a{b}}!')).toBe('{{client_name|a{b}}');
  expect(wrongVariable('Привет, {{client_name|коллега}}, {"код": 1}')).toBeNull();
  expect(wrongVariable('Без переменных')).toBeNull();
});

test('значения чистятся: ссылка в имени или теме клиента ссылкой не становится, перенос строки убран', () => {
  const clean = templateValuesOf({ clientName: 'http://evil.example', number: 7, title: 'Срочно\nwww.evil.example', staffName: null, orgName: null });
  expect(clean).toEqual({ client_name: '', ticket_number: 'SUP-7', ticket_title: 'Срочно www․evil․example', staff_name: '', org_name: '' });
  expect(Array.from(templateValuesOf({ clientName: 'Я'.repeat(500), number: 7, title: '', staffName: null, orgName: null }).client_name).length).toBeLessThan(130);
});
