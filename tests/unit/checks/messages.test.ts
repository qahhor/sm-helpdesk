import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkCompleteness, checkIcu, checkReform, checkTerms, checkWords } from '../../../scripts/checks/messages.mjs';
import { LOCALES } from '@/i18n/locales';

/** Строит вложенный объект по ключу с точками: nest('a.b', 1) даёт { a: { b: 1 } }. */
type Tree = { [key: string]: string | Tree };
const nest = (key: string, value: string): Tree =>
  key
    .split('.')
    .reverse()
    .reduce<string | Tree>((inner, part) => ({ [part]: inner }), value) as Tree;

test('полнота: ключ есть в ru и нет в uz', () => {
  expect(checkCompleteness({ ru: { a: 'x', b: 'y' }, uz: { a: 'x' }, en: { a: 'x', b: 'y' } })).toEqual([
    { locale: 'uz', key: 'b', problem: 'missing' },
  ]);
});

test('полнота: лишний ключ, которого нет в ru', () => {
  expect(checkCompleteness({ ru: { a: 'x' }, uz: { a: 'x', z: 'q' }, en: { a: 'x' } })).toEqual([
    { locale: 'uz', key: 'z', problem: 'extra' },
  ]);
});

test('полнота: вложенные ключи называются через точку, пустая строка считается пропуском', () => {
  expect(
    checkCompleteness({ ru: { client: { home: { title: 'x' } } }, uz: { client: { home: { title: ' ' } } }, en: {} }),
  ).toEqual([
    { locale: 'uz', key: 'client.home.title', problem: 'empty' },
    { locale: 'en', key: 'client.home.title', problem: 'missing' },
  ]);
});

test('ICU: сломанная строка и потерянная подстановка', () => {
  expect(
    checkIcu({
      ru: { a: '{n, plural, one {# день} few {# дня} many {# дней} other {# дня}}' },
      uz: { a: '{n, plural, one {# kun' },
      en: { a: 'days' },
    }),
  ).toEqual([
    { locale: 'uz', key: 'a', problem: 'icu-syntax' },
    { locale: 'en', key: 'a', problem: 'missing-argument:n' },
  ]);
});

test('ICU: подстановка внутри вариантов множественного числа учитывается', () => {
  expect(
    checkIcu({
      ru: { a: '{name}, у вас {n, plural, one {# обращение} other {# обращений}}' },
      uz: { a: '{name}, sizda {n, plural, one {# murojaat} other {# murojaat}}' },
      en: { a: 'You have {n, plural, one {# request} other {# requests}}' },
    }),
  ).toEqual([{ locale: 'en', key: 'a', problem: 'missing-argument:name' }]);
});

test.each([
  ['ru', 'client.x', 'Ваш тикет создан', 'forbidden:тикет'],
  ['ru', 'client.x', 'Список тикетов', 'forbidden:тикет'],
  ['ru', 'client.x', 'Обращение в очереди', 'forbidden:очеред'],
  ['ru', 'agent.x', 'Очередь первой линии', null],
  ['ru', 'common.x', 'Точно ответим сегодня', 'forbidden:точно'],
  ['ru', 'common.x', 'Точность расчёта', null],
  ['ru', 'agent.x', 'Новая заявка', 'forbidden:заявк'],
  ['ru', 'agent.x', 'Вопросы FAQ', 'forbidden:FAQ'],
  ['uz', 'client.x', 'Dala xodimlari', 'forbidden:dala'],
  ['uz', 'agent.x', 'dalada ishlash', 'forbidden:dala'],
  ['en', 'client.x', 'Smartup ERP support', 'forbidden:Smartup ERP'],
  ['en', 'client.x', 'Your ticket was created', 'forbidden:ticket'],
  ['en', 'agent.x', 'Ticket queue', null],
  ['ru', 'client.x', 'Запрос на обслуживание', null],
  ['ru', 'client.x', 'Специфический случай', null],
  ['ru', 'client.x', `Статус ${String.fromCharCode(0x2014)} открыт`, 'forbidden:U+2014'],
  // Клиент читает и страницы входа, и письма, и сообщения бота (проверка main, Q14).
  ['ru', 'auth.x', 'Ваше обращение в очереди', 'forbidden:очеред'],
  ['en', 'mail.x', 'Your ticket is ready', 'forbidden:ticket'],
  ['uz', 'bot.x', 'SLA muddati', 'forbidden:SLA'],
  // Публикация по-узбекски одним словом: e'lon qilish (glossary.csv; проверка K1-K2, F18).
  ['uz', 'agent.x', "Maqola chop etildi", "forbidden:chop et"],
  // Правила записаны в действующей записи латиницы и ловят нарушение в новой (õ, ğ, ş, ç).
  ['uz', 'agent.x', 'Maqolani çop etiş', 'forbidden:chop et'],
  ['uz', 'client.x', 'Eskalatsiya qiliş', 'forbidden:eskalatsiya'],
  ['uz', 'kb.x', 'Ma’lumotnoma bõyiça qidiruv', "forbidden:ma'lumotnoma"],
  ['uz', 'agent.x', "Maqola e'lon qilindi", null],
  // Справка по-узбекски Yordam: одно понятие одним словом на экранах читателя (glossary.csv; находка U-M9). В рабочем
  // месте ma'lumotnoma значит справочник модулей, там слово остаётся.
  ['uz', 'kb.x', "Ma'lumotnoma bo'yicha qidiruv", "forbidden:ma'lumotnoma"],
  ['uz', 'kbReader.x', "Smartup ma'lumotnomasi", "forbidden:ma'lumotnoma"],
  ['uz', 'agent.x', "Modullar ma'lumotnomasi", null],
])('слова: %s %s "%s"', (locale, key, value, expected) => {
  const got = checkWords({ [locale]: nest(key, value) }).map((p) => p.problem);
  expect(got).toEqual(expected ? [expected] : []);
});

test('настоящие файлы сообщений проходят все три проверки', () => {
  const sources = Object.fromEntries(
    LOCALES.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'))]),
  );
  expect(checkCompleteness(sources)).toEqual([]);
  expect(checkIcu(sources)).toEqual([]);
  expect(checkWords(sources)).toEqual([]);
  expect(checkTerms(sources)).toEqual([]);
});

test('термины: пространство по-узбекски makon, а не maydon (поле) (проверка K1-K2, F8)', () => {
  expect(checkTerms({ ru: { a: 'Пространство не найдено.' }, uz: { a: 'Maydon topilmadi.' } })).toEqual([{ locale: 'uz', key: 'a', problem: 'term:maydon' }]);
  expect(checkTerms({ ru: { a: 'Пространство не найдено.' }, uz: { a: 'Makon topilmadi.' } })).toEqual([]);
  // В строке есть и поле, и пространство: maydon означает поле.
  expect(checkTerms({ ru: { a: 'Проверьте поля: раздел из пространства.' }, uz: { a: "Maydonlarni tekshiring: bo'lim makondan." } })).toEqual([]);
});

test('ICU: лишняя подстановка, которой нет в русской строке (ревью I3)', () => {
  expect(checkIcu({ ru: { a: 'Привет, {name}' }, uz: { a: 'Salom, {name}, {count} ta' }, en: { a: 'Hello, {name}' } })).toEqual([
    { locale: 'uz', key: 'a', problem: 'extra-argument:count' },
  ]);
});

test('термины: maydon ловится и в строке новой записи', () => {
  expect(checkTerms({ ru: { a: 'Пространство не найдено.' }, uz: { a: 'Şu maydon topilmadi.' } })).toEqual([{ locale: 'uz', key: 'a', problem: 'term:maydon' }]);
});

test('запись: узбекская строка в действующей записи латиницы названа, в новой нет', () => {
  const problem = 'legacy-script: выполните node scripts/i18n/uz-reform.mjs --write';
  expect(
    checkReform({
      ru: { a: 'Удалить', b: 'Удалить', c: 'Откройте Chrome', d: '{n, plural, one {# чат} other {# чатов}}' },
      uz: { a: "O'chirish", b: 'Õçiriş', c: 'Chrome brauzerini oçing', d: '{n, plural, one {# ta chat} other {# ta çat}}' },
      en: { a: 'Delete', b: 'Delete', c: 'Open Chrome', d: '{n, plural, one {# chat} other {# chats}}' },
    }),
  ).toEqual([
    { locale: 'uz', key: 'a', problem },
    { locale: 'uz', key: 'd', problem },
  ]);
});

test('узбекский: буквы чужих латинских алфавитов не проходят (вычитка 25.12.2026)', () => {
  // В 73 строках вместо õ стояла ö, вместо ng стояла ň, вместо I и i турецкие İ и ı: перевод в новую запись такие
  // буквы не меняет, поэтому проверка записи их не видела.
  expect(
    checkReform({
      ru: { a: 'Добавить шаг', b: 'Внутренние записи', c: 'Выберите звонок', d: 'Переписка', e: 'Удалить' },
      uz: { a: 'Qadam qöşiş', b: 'İçki yozuvlar', c: 'Qõnğiroqni tanlaň', d: 'Yozışma', e: 'Õçiriş' },
      en: { a: 'Add step', b: 'Internal notes', c: 'Choose a call', d: 'Conversation', e: 'Delete' },
    }),
  ).toEqual([
    { locale: 'uz', key: 'a', problem: 'foreign-letter: ö' },
    { locale: 'uz', key: 'b', problem: 'foreign-letter: İ' },
    { locale: 'uz', key: 'c', problem: 'foreign-letter: ň' },
    { locale: 'uz', key: 'd', problem: 'foreign-letter: ı' },
  ]);
});
