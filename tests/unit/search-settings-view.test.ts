import { expect, test } from 'vitest';
import { changeCount, editorRange, indexStatus, insertSample } from '@/app/[locale]/(agent)/agent/settings/search/view';

test('поиск: лимит не расходуют пустые строки и комментарии', () => {
  expect(changeCount(' \n # пример\nзаказ, order\r\n\nсчёт => invoice')).toBe(2);
  expect(changeCount('# только заметки')).toBe(0);
});

test('номер ошибки указывает на физическую строку, включая пропуски и комментарии', () => {
  const text = '# abc\n\nстрока\nошибка\n';
  const range = editorRange(text, 4);
  expect(text.slice(range.start, range.end)).toBe('ошибка');
  expect(editorRange('а\nб', 1)).toEqual({ start: 0, end: 1 });
});

test('пример дополняет черновик и не перезаписывает строки', () => {
  expect(insertSample('форма = слово', 'a = b')).toBe('форма = слово\na = b');
  expect(insertSample('x\n', 'a')).toBe('x\na');
  expect(insertSample('', 'пример')).toBe('пример');
});

test('пустая очередь не подтверждает работу Typesense, ошибки имеют приоритет', () => {
  const queue = { pending: 0, dropped: 0, lagSec: 0 };
  expect(indexStatus('postgres', null)).toBe('stored');
  expect(indexStatus('stub', null)).toBe('test');
  expect(indexStatus('typesense', null)).toBe('unknown');
  expect(indexStatus('typesense', queue)).toBe('empty');
  expect(indexStatus('typesense', { ...queue, pending: 2, lagSec: 300 })).toBe('waiting');
  expect(indexStatus('typesense', { ...queue, pending: 2, lagSec: 301 })).toBe('delayed');
  expect(indexStatus('typesense', { pending: 1, dropped: 1, lagSec: 900 })).toBe('failed');
});
