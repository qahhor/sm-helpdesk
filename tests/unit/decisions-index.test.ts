import { expect, test } from 'vitest';
// @ts-expect-error сценарий сборки на JavaScript без описаний типов
import { buildIndex, decisionsIndexOutOfDate, describeDecision } from '../../scripts/docs/decisions-index.mjs';

// Индекс решений (план HO1, В3): новый разработчик находит решение по номеру и названию, а не перебором 400 файлов.

test('строка индекса: номер из имени файла, заголовок без номера, первая дата из начала файла', () => {
  expect(describeDecision('0567-hdk2-improve.md', '# 0567. HDK2: второй круг\n\nДата: 17.12.2026. План.\n')).toEqual({
    number: '0567',
    title: 'HDK2: второй круг',
    date: '17.12.2026',
    file: '0567-hdk2-improve.md',
  });
  // Черта в заголовке не ломает таблицу, решение без даты остаётся в индексе.
  expect(describeDecision('0001-a.md', '# 0001: a | b\n')).toMatchObject({ title: 'a / b', date: '' });
});

test('индекс идёт по порядку имён, пропускает посторонние файлы и называет номера, занятые дважды', () => {
  const index = buildIndex([
    { name: '0126-b.md', text: '# 0126. Второе\n' },
    { name: 'README.md', text: '# Решения: индекс\n' },
    { name: '0126-a.md', text: '# 0126. Первое\n' },
    { name: '0002-x.md', text: '# 0002. Раньше\n' },
  ]);
  const rows = index.split('\n').filter((line) => /^\| \d{4} /.test(line));
  expect(rows.map((row) => row.split('|')[2]?.trim())).toEqual(['Раньше', 'Первое', 'Второе']);
  expect(index).toContain('Всего решений: 3.');
  expect(index).toContain('Номера, занятые дважды: 0126');
});

test('индекс в репозитории собран из нынешнего каталога решений', () => {
  expect(decisionsIndexOutOfDate()).toEqual([]);
});
