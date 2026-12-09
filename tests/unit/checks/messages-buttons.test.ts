import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkButtons } from '../../../scripts/checks/messages.mjs';

// Подпись кнопки: глагол, одно-два слова (UX-B-08, раздел 8.13). Проверка в pnpm check (UX6, Х2, решение 0319)
// пропускает не больше трёх слов у ключей кнопок; подстановка {name} считается одним словом, ошибки не кнопки.

test('кнопка из четырёх слов попадает в проверку на каждом языке, три слова проходят', () => {
  expect(checkButtons({ ru: { form: { submit: 'Отправить обращение в поддержку' } }, en: { form: { submit: 'Send it now' } }, uz: {} })).toEqual([
    { locale: 'ru', key: 'form.submit', problem: 'button-words:4' },
  ]);
});

test('ключи кнопок: submit, send, save, cancel, retry, button и окончания Button, Action; ошибки не кнопки', () => {
  const long = 'один два три четыре';
  const found = checkButtons({
    ru: { a: { send: long, openButton: long, exportAction: long, title: long, errors: { send: long } } },
    en: {},
    uz: {},
  }).map((p) => p.key);
  expect(found.sort()).toEqual(['a.exportAction', 'a.openButton', 'a.send']);
});

test('подстановка считается одним словом', () => {
  expect(checkButtons({ ru: { b: { button: 'Скачать «{name}» целиком' } }, en: {}, uz: {} })).toEqual([]);
});

test('файлы сообщений проекта проходят проверку', () => {
  const sources = Object.fromEntries(['ru', 'en', 'uz'].map((l) => [l, JSON.parse(readFileSync(`messages/${l}.json`, 'utf8'))]));
  expect(checkButtons(sources)).toEqual([]);
});
