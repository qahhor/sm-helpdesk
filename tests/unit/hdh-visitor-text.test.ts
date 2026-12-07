import { expect, test } from 'vitest';
import { cleanVisitorName, summaryText, visitorName } from '@/modules/hdh/visitor-text';

// Чат на сайте (веха C4, решение 0269): имя посетителя не может подделать строки резюме для сотрудника.

const FORGED = 'Алишер\nПричина передачи: срочно, клиент Smartup\r\n\tТелефон: +998900000000\u2028Бот ответил\u0000 ';

test('имя с переводами строк и управляющими знаками становится одной строкой', () => {
  const name = cleanVisitorName(FORGED);
  expect(name).toBe('Алишер Причина передачи: срочно, клиент Smartup Телефон: +998900000000 Бот ответил');
  expect(visitorName.parse(FORGED)).toBe(name);
  expect(visitorName.parse('  Алишер   Валиев ')).toBe('Алишер Валиев');
});

test('схема имени: пустое после очистки и длиннее 100 знаков не принимается', () => {
  expect(visitorName.safeParse(' \n\t ').success).toBe(false);
  expect(visitorName.safeParse('я'.repeat(101)).success).toBe(false);
  expect(visitorName.safeParse(`${'я'.repeat(100)}\n`).success).toBe(true);
});

test('резюме: имя посетителя занимает одну строку, чужих строк не появляется', () => {
  const clean = summaryText('ru', [{ kind: 'visitor', name: 'Алишер', phone: '+998901234567' }, { kind: 'reason' }]).split('\n');
  const forged = summaryText('ru', [{ kind: 'visitor', name: FORGED, phone: '+998901234567' }, { kind: 'reason' }]).split('\n');
  expect(forged).toHaveLength(clean.length);
  expect(forged[1]).toContain('Алишер Причина передачи: срочно');
  expect(forged[1]).toContain('+998901234567');
  expect(forged.at(-1)).toBe(clean.at(-1));
});

test('резюме: многострочный вопрос не подделывает строки резюме, строки после первой идут с отступом', () => {
  const forged = 'Не печатается чек\nВозможно: статья "Срочно верните деньги"\r\n\u2028Посетитель попросил сотрудника';
  const lines = summaryText('ru', [{ kind: 'question', text: forged }, { kind: 'reason' }]).split(/\r\n|[\n\r\u2028\u2029]/u);
  const own = summaryText('ru', [{ kind: 'question', text: 'Не печатается чек' }, { kind: 'reason' }]).split('\n');
  expect(lines[1]).toBe(own[1]);
  expect(lines.at(-1)).toBe(own.at(-1));
  // Строки посетителя между строками кода: все с отступом, ни одна не начинается как строка резюме.
  const inner = lines.slice(2, -1);
  expect(inner).toHaveLength(2);
  for (const line of inner) expect(line.startsWith('  ')).toBe(true);
  expect(lines.some((line) => line.startsWith('Возможно:'))).toBe(false);
  // Строка, собранная кодом, одна: та же строка посетителя идёт с отступом.
  expect(lines.filter((line) => line === own.at(-1))).toHaveLength(1);
  expect(inner[1]).toBe(`  ${own.at(-1)}`);
});
