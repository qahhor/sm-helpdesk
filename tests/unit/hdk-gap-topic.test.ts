import { expect, test } from 'vitest';
import { groupTopics, topicKey } from '@/modules/hdk/gap-topic';

// Веха K4, задача 5 (KB-26; решение 9 плана K4): ключ темы пробела это свёрнутый текст без стоп-слов. Запросы,
// которые отличаются регистром, порядком слов, знаками, служебными словами и замаскированными данными, дают одну тему.

test('case, word order, punctuation and stop words do not change the key', () => {
  const key = topicKey('Как закрыть кассовую смену?');
  expect(key).toBe('закрыть кассовую смену');
  expect(topicKey('  кассовую СМЕНУ закрыть  ')).toBe(key);
  expect(topicKey('как закрыть кассовую смену, пожалуйста!')).toBe(key);
  expect(topicKey('Закрыть: кассовую - смену')).toBe(key);
  // Буква "ё" и полноширинные знаки сворачиваются; повтор слова не меняет ключ.
  expect(topicKey('Ещё отчёт отчёт')).toBe(topicKey('еще отчет'));
});

test('masked data is not part of the key, negation is kept', () => {
  expect(topicKey('не приходит код на *** ***')).toBe('код не приходит');
  expect(topicKey('приходит код')).not.toBe(topicKey('не приходит код'));
  expect(topicKey('*** ***')).toBe('');
  expect(topicKey('и в на')).toBe('');
});

test('uzbek and english stop words fold the same way', () => {
  expect(topicKey("Qanday qilib to'lov qaytariladi?")).toBe(topicKey("to'lov qaytariladi"));
  expect(topicKey("toʻlov qaytariladi")).toBe(topicKey("to'lov qaytariladi"));
  expect(topicKey('How do I close the cash shift')).toBe('cash close shift');
});

test('key is bounded', () => {
  expect(topicKey(Array.from({ length: 200 }, (_, i) => `слово${i}`).join(' ')).length).toBeLessThanOrEqual(200);
});

test('groupTopics counts per source, module and key and keeps the latest text and up to five examples', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 10, n));
  const groups = groupTopics([
    { source: 'search', text: 'как закрыть смену', locale: 'ru', moduleId: null, on: day(1) },
    { source: 'search', text: 'Закрыть смену', locale: 'ru', moduleId: null, on: day(3) },
    { source: 'search', text: 'смену закрыть', locale: 'uz', moduleId: null, on: day(2) },
    { source: 'search', text: 'закрыть смену', locale: 'ru', moduleId: 'm1', on: day(2) },
    { source: 'ticket', text: 'закрыть смену', locale: 'ru', moduleId: null, on: day(2) },
    { source: 'ticket', text: '*** ***', locale: 'ru', moduleId: null, on: day(2) },
    ...Array.from({ length: 7 }, (_, i) => ({ source: 'ai_handoff' as const, text: `печать ценников${'!'.repeat(i)}`, locale: 'ru' as const, moduleId: null, on: day(10 + i) })),
  ]);
  expect(groups.map((g) => [g.source, g.moduleId, g.topicKey, g.count])).toEqual([
    ['search', null, 'закрыть смену', 3],
    ['search', 'm1', 'закрыть смену', 1],
    ['ticket', null, 'закрыть смену', 1],
    ['ai_handoff', null, 'печать ценников', 7],
  ]);
  expect(groups[0]).toMatchObject({ topic: 'Закрыть смену', locale: 'ru', lastSeenOn: day(3), examples: ['Закрыть смену', 'смену закрыть', 'как закрыть смену'] });
  expect(groups[3]!.examples).toHaveLength(5);
  expect(groups[3]!.examples[0]).toBe('печать ценников!!!!!!');
});

test('a group is visible to the AI staff only when every hit is a visitor search (decision 0259, point 11)', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 10, n));
  const groups = groupTopics([
    { source: 'search', text: 'закрыть смену', locale: 'ru', moduleId: null, on: day(1), visitor: true },
    { source: 'search', text: 'смену закрыть', locale: 'ru', moduleId: null, on: day(2), visitor: true },
    { source: 'search', text: 'печать ценников', locale: 'ru', moduleId: null, on: day(1), visitor: true },
    { source: 'search', text: 'ценников печать', locale: 'ru', moduleId: null, on: day(3) },
    { source: 'ticket', text: 'выгрузка остатков', locale: 'ru', moduleId: null, on: day(1) },
  ]);
  expect(Object.fromEntries(groups.map((g) => [g.topicKey, g.agentVisible]))).toEqual({ 'закрыть смену': true, 'печать ценников': false, 'выгрузка остатков': false });
});
