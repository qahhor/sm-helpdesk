import { expect, test } from 'vitest';
import { answerExcerpt, readFilters, templateList, queryFor } from '@/app/[locale]/(agent)/agent/settings/templates/directory';
import { renderTemplate } from '@/lib/templates';

const rows = [
  { shortcut: 'pay', title: 'Оплата', moduleId: null, isEnabled: true, body: { ru: 'Чек', uz: 'Chek', en: 'Receipt' } },
  { shortcut: 'pay-card', title: 'Карта', moduleId: 'a', isEnabled: false, body: { ru: 'Чек по карте' } },
  { shortcut: 'ship', title: 'Заказ', moduleId: 'b', isEnabled: true, body: { ru: 'Дата отгрузки', uz: 'Yetkazib beriş' } },
];

test('код через слеш, название и текст на трёх языках', () => {
  const match = (q: string) => templateList(rows, readFilters({ q })).rows.map(row => row.shortcut);
  expect(match('/PAY')).toEqual(['pay', 'pay-card']);
  expect(match('оплата')).toEqual(['pay']);
  expect(match('ЧЕК ПО')).toEqual(['pay-card']);
  expect(match('yetkazib')).toEqual(['ship']);
  expect(match('receipt')).toEqual(['pay']);
});

test('модуль, состояние и недостающий перевод вместе, счётчики до отбора состояния', () => {
  const result = templateList(rows, readFilters({ translation: 'en', state: 'off' }));
  expect(result.counts).toEqual({ all: 2, on: 1, off: 1 });
  expect(result.rows).toEqual([rows[1]]);
  expect(templateList(rows, readFilters({ module: 'shared', translation: 'full' })).rows).toEqual([rows[0]]);
  expect(templateList(rows, readFilters({ module: 'b', state: 'on' })).rows).toEqual([rows[2]]);
  expect(queryFor(readFilters({ q: ' а & б ', state: 'any', translation: 'unknown', next: 'https://example.org' }))).toBe('?q=%D0%B0+%26+%D0%B1');
});

test('предпросмотр и ответ используют один выбор языка', () => {
  expect(renderTemplate(rows[2]!, 'uz')).toEqual({ text: 'Yetkazib beriş', fallback: false });
  expect(renderTemplate(rows[2]!, 'en')).toEqual({ text: 'Дата отгрузки', fallback: true });
});

test('фрагмент ответа показывает найденный перевод, даже если совпадение в конце длинного текста', () => {
  const body = { ru: 'Дата отгрузки', en: 'Hello. '.repeat(900) + 'Delivery date' };
  expect(answerExcerpt(body, 'DELIVERY')).toEqual({ lang: 'en', text: expect.stringMatching(/^….*Delivery date$/) });
  expect(answerExcerpt(body, 'ship')).toEqual({ lang: 'ru', text: body.ru });
  expect(answerExcerpt(body, '')).toEqual({ lang: 'ru', text: body.ru });
});
