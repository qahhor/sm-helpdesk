import { expect, test } from 'vitest';
import { combineGuides, findGuides, guideAnchor, highlightParts, type GuideSource } from '@/app/[locale]/(agent)/agent/playbooks/catalog';

const base: GuideSource = { moduleId: null, type: 'bug', bookId: 'first', items: ['Проверен отчёт'], owner: 'Алишер' };
const trade = { ...base, bookId: 'second', moduleId: 'trade', items: ['Номер накладной', 'Права на склад'] };
const article = { moduleId: 'trade', type: 'bug', number: 27, title: 'Синхронизация с сервером', published: false };
const labels = { modules: { trade: 'Торговля' }, types: { bug: 'Ошибка', question: 'Вопрос' }, general: 'Все модули', missing: 'Архив' };

test('для пары до публикации работает памятка, после публикации пункты регламента, якорь отчёта сохранён', () => {
  const original = combineGuides([trade], [article], labels);
  expect(original).toHaveLength(1);
  expect(original[0]?.items).toEqual(trade.items);
  const published = combineGuides([trade], [{ ...article, published: true, items: ['Статус обмена'] }], labels);
  expect(published).toHaveLength(1);
  expect(published[0]?.items).toEqual(['Статус обмена']);
  expect(published[0]?.id).toBe('playbook-second');
  expect(findGuides(published, 'склад', '', '')).toHaveLength(0);
  expect(findGuides(published, '#27', '', '')).toHaveLength(1);
});

test('поиск по словам, пунктам и автору, фильтр по модулю и типу', () => {
  const guides = combineGuides([base, trade, { ...base, bookId: 'third', type: 'question' }], [], labels);
  expect(findGuides(guides, 'ОТЧЕТ  Алиш', '', 'bug')).toHaveLength(1);
  expect(findGuides(guides, '  СКЛАД  наклад ', 'trade', '').map((row) => row.id)).toEqual(['playbook-second']);
  expect(findGuides(guides, 'Торговля', '', 'question')).toEqual([]);
  expect(findGuides(guides, '', 'general', '')).toHaveLength(2);
  expect(findGuides(guides, '', '', 'bug')).toHaveLength(2);
});

test('одна статья для разных модулей не смешивает шаги, черновик не подменяет действующую инструкцию', () => {
  const guides = combineGuides([], [article, { ...article, moduleId: null, published: true, items: ['Общий шаг'] }], labels);
  expect(guides).toHaveLength(2);
  expect(guides.find((row) => row.moduleId === 'trade')?.items).toEqual([]);
  expect(guides.find((row) => !row.moduleId)?.items).toEqual(['Общий шаг']);
  expect(new Set(guides.map((row) => row.id)).size).toBe(2);
  expect(guideAnchor('trade', 'bug')).toBe('regulation-trade-bug');
});

test('подсветка сохраняет исходный текст, учитывает ё и воспринимает спецсимволы буквально', () => {
  expect(highlightParts('Отчёт [1] и отчёт', 'отчет [1]')).toEqual([
    { text: 'Отчёт', match: true }, { text: ' ', match: false }, { text: '[1]', match: true },
    { text: ' и ', match: false }, { text: 'отчёт', match: true },
  ]);
  expect(highlightParts('склад', 'скл склад')).toEqual([{ text: 'склад', match: true }]);
});
