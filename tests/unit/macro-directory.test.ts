import { expect, test } from 'vitest';
import { macroDirectory, macroFilters, macroQuery, previewStep } from '@/app/[locale]/(agent)/agent/settings/macros/directory';

const items = [
  { name: 'Запросить отчёт', isEnabled: true, isValid: true, kinds: ['reply_template'], summary: 'Вставить шаблон', details: 'Отгрузка' },
  { name: 'Сверка', isEnabled: false, isValid: true, kinds: ['set_priority'], summary: 'Сменить приоритет', details: 'P2' },
  { name: 'Передача', isEnabled: true, isValid: false, kinds: [], summary: '', details: '' },
];

test('поиск по шагам сохраняет позиции, фильтры доступности учитывают негодные макросы', () => {
  const result = macroDirectory(items, macroFilters({ find: 'приоритет', kind: 'set_priority' }));
  expect(result.rows.map(row => row.position)).toEqual([2]);
  expect(result.counts).toEqual({ all: 1, enabled: 0, disabled: 1, invalid: 0 });
  expect(macroDirectory(items, macroFilters({})).counts).toEqual({ all: 3, enabled: 1, disabled: 1, invalid: 1 });
  expect(macroDirectory(items, macroFilters({ find: 'отгрузка', state: 'enabled' })).rows[0]?.position).toBe(1);
  expect(macroQuery(macroFilters({ find: 'P2', state: 'disabled', kind: 'set_priority', back: 'outside' }))).toBe('?find=P2&kind=set_priority&state=disabled');
  expect(macroQuery(macroFilters({ find: ['a'], state: 'oops', kind: 'strange' }))).toBe('');
});

test('предпросмотр отличает неподходящее значение от заполненного шага, не выдаёт идентификатор', () => {
  const options = { actions: [{ value: 'set_priority', label: 'Приоритет' }], actionValues: { set_priority: [{ value: 'p2', label: 'P2' }] } };
  const step = { key: 1, action: 'set_priority', text: '', value: 'p2' };
  expect(previewStep(step, options)).toMatchObject({ title: 'Приоритет', value: 'P2', ready: true });
  expect(previewStep({ ...step, value: 'old' }, options)).toMatchObject({ value: '', ready: false });
});
