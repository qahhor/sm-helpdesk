import { expect, test } from 'vitest';
import { findMentions } from '@/modules/hdt/util';

// Упоминания коллег во внутренней заметке (UX-A-05; план M3, задача 8): "@" и имя сотрудника.

const people = [
  { userId: 'kamila', name: 'Камила Юсупова' },
  { userId: 'aziz-k', name: 'Азиз Каримов' },
  { userId: 'aziz-r', name: 'Азиз Рахимов' },
  { userId: 'rustam', name: 'Rustam Aliev' },
];

test('полное имя и имя, если оно единственное, без учёта регистра', () => {
  expect(findMentions('@Камила Юсупова, посмотри логи', people)).toEqual(['kamila']);
  expect(findMentions('@камила посмотри логи', people)).toEqual(['kamila']);
  expect(findMentions('Передаю @rustam и @Камила.', people)).toEqual(['rustam', 'kamila']);
});

test('два сотрудника с одним именем: упоминание только полным именем', () => {
  expect(findMentions('@Азиз проверь', people)).toEqual([]);
  expect(findMentions('@Азиз Рахимов проверь', people)).toEqual(['aziz-r']);
});

test('часть имени, адрес почты и повтор не создают лишних упоминаний', () => {
  expect(findMentions('@Ками посмотри', people)).toEqual([]);
  expect(findMentions('пишите на support@Камила.uz', people)).toEqual([]);
  expect(findMentions('@Камила и снова @Камила Юсупова', people)).toEqual(['kamila']);
  expect(findMentions('без упоминаний', people)).toEqual([]);
});

// CR-10 разбора Crisp (решение 0530): "@L2" и другие линии упоминают всех действующих сотрудников этой роли.
const staff = [
  { userId: 'l1-a', name: 'Камила Юсупова', role: 'agent_l1' },
  { userId: 'l2-a', name: 'Азиз Каримов', role: 'agent_l2' },
  { userId: 'l2-b', name: 'Rustam Aliev', role: 'agent_l2' },
  { userId: 'prod', name: 'Лола Ахмедова', role: 'product' },
  { userId: 'sale', name: 'Бобур Турсунов', role: 'sales' },
  { userId: 'care', name: 'Нигора Саидова', role: 'care' },
];

test('упоминание линии: все сотрудники роли, без учёта регистра и в порядке появления', () => {
  expect(findMentions('@L2 посмотрите логи', staff)).toEqual(['l2-a', 'l2-b']);
  expect(findMentions('@l1, @продукт, взгляните', staff)).toEqual(['l1-a', 'prod']);
  expect(findMentions('@Продажи и @Care', staff)).toEqual(['sale', 'care']);
  expect(findMentions('@product @sales @забота', staff)).toEqual(['prod', 'sale', 'care']);
  expect(findMentions('@Вторая линия и @первая  линия, гляньте', staff)).toEqual(['l2-a', 'l2-b', 'l1-a']);
  expect(findMentions('@вторая проверь', staff)).toEqual([]);
});

test('линия и человек из неё вместе не дают повторов; часть слова и почта не считаются', () => {
  expect(findMentions('@Rustam и @L2', staff)).toEqual(['l2-b', 'l2-a']);
  expect(findMentions('@L22 и @l2x и l2@L2.uz', staff)).toEqual([]);
  expect(findMentions('@продуктовый вопрос', staff)).toEqual([]);
});

test('без ролей в списке упоминание линии никого не находит', () => {
  expect(findMentions('@L2 проверь', people)).toEqual([]);
});

const twins = [...staff, { userId: 'twin', name: 'Камила Юсупова', role: 'product' }];
const pick = { index: 0, userId: 'twin', length: 'Камила Юсупова'.length };

test('полные тёзки: ручной ввод не угадывает адресата, выбор привязан к конкретному знаку @', () => {
  expect(findMentions('@Камила Юсупова', twins)).toEqual([]);
  expect(findMentions('@Камила Юсупова', [...twins].reverse())).toEqual([]);
  expect(findMentions('aa@bb.uz\n@Камила Юсупова, @Rustam и @L2', twins, [{ ...pick, index: 1 }])).toEqual(['twin', 'l2-b', 'l2-a']);
  expect(findMentions('@Камила Юсупова @Камила Юсупова', twins, [pick, { ...pick, index: 1, userId: 'l1-a' }])).toEqual(['twin', 'l1-a']);
});

test('выбранный адресат должен по-прежнему быть в справочнике и совпадать с именем в тексте', () => {
  expect(() => findMentions('@Камила Юсупова', staff, [pick])).toThrow();
  expect(() => findMentions('@Камила Юсупова', twins, [{ ...pick, userId: 'sale' }])).toThrow();
  expect(() => findMentions('@Камила Юсупова', twins, [{ ...pick, index: 1 }])).toThrow();
  expect(() => findMentions('@Камила Юсупова', twins, [pick, pick])).toThrow();
  expect(() => findMentions('@Камила Юсупова', twins, [{ ...pick, length: 6 }])).toThrow();
  expect(() => findMentions('a@Камила Юсупова', twins, [pick])).toThrow();
  expect(() => findMentions('@Камила Юсупова2', twins, [pick])).toThrow();
});
