import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { englishWords, mapIcuText, notReformed, toReformGlossaryCsv, toReformMarkdown, toReformMessage } from '../../scripts/i18n/uz-reform-core.mjs';
import { flatten } from '../../scripts/checks/messages.mjs';

// Перевод строк интерфейса и документов в новую запись узбекской латиницы (решение владельца от 08.12.2026).

test.each([
  ['обычный текст', "o'chirib qo'yish", 'turn off', 'õçirib qõyiş'],
  ['g с апострофом', "G'oya va g'oyalar", 'Idea and ideas', 'Ğoya va ğoyalar'],
  ['tutuq остаётся прямым апострофом', 'Ma’lumot e’lon qilindi', 'Published', "Ma'lumot e'lon qilindi"],
  ['Sh в начале предложения', 'Shahar tanlang. Shu yerda.', 'Choose a city. Here.', 'Şahar tanlang. Şu yerda.'],
  ['заглавные', 'JSHSHIR raqami', 'PINFL number', 'JŞŞIR raqami'],
  ['переменные', "{count} ta murojaat o'chirildi, {shaxs} ko'rdi", '{count} requests deleted, {shaxs} saw', "{count} ta murojaat õçirildi, {shaxs} kõrdi"],
  ['число и дата', '{n, number} ta ish, {when, date, short} chiqdi', '{n, number} jobs, {when, date, short}', '{n, number} ta iş, {when, date, short} çiqdi'],
  [
    'plural: заголовок и ключи веток остаются, текст веток переводится',
    "{count, plural, =0 {Murojaat yo'q} one {# ta ochiq murojaat} other {# ta ochiq murojaat}}",
    '{count, plural, =0 {No requests} one {# open request} other {# open requests}}',
    '{count, plural, =0 {Murojaat yõq} one {# ta oçiq murojaat} other {# ta oçiq murojaat}}',
  ],
  [
    'select: ключ с sh и ch остаётся',
    "{status, select, shipped {Jo'natildi} checked {Tekshirildi, chiqdi} other {Boshqa holat}}",
    '{status, select, shipped {Shipped} checked {Checked} other {Other}}',
    '{status, select, shipped {Jõnatildi} checked {Tekşirildi, çiqdi} other {Boşqa holat}}',
  ],
  [
    'вложенные скобки',
    "{kind, select, chat {{count, plural, one {# ta chat ochildi} other {# ta chat ochildi}}} other {Hech narsa {name} uchun}}",
    '{kind, select, chat {{count, plural, one {# chat opened} other {# chats opened}}} other {Nothing for {name}}}',
    '{kind, select, chat {{count, plural, one {# ta çat oçildi} other {# ta çat oçildi}}} other {Heç narsa {name} uçun}}',
  ],
  ['теги', "<b>Shoshilinch</b> murojaat: <link>ko'rish</link> <0>och</0><br/>", '<b>Urgent</b>: <link>view</link> <0>open</0><br/>', '<b>Şoşilinç</b> murojaat: <link>kõrish</link> <0>oç</0><br/>'.replace('kõrish', 'kõriş')],
  ['адрес', "Sahifani oching: https://hub.example.uz/shop/checkout?o'=1.", 'Open the page: https://hub.example.uz/shop/checkout.', 'Sahifani oçing: https://hub.example.uz/shop/checkout?o\'=1.'],
  ['домен и путь', 'Manzil chat.example.uz/shaxsiy yoki docs/guides/staff.uz.md', 'Address', 'Manzil chat.example.uz/shaxsiy yoki docs/guides/staff.uz.md'],
  ['почта', "Yozing: shoshilinch@chorsu.uz, javob beramiz", 'Write to us', 'Yozing: shoshilinch@chorsu.uz, javob beramiz'],
  ['команды бота', "/start bosing, so'ng /status, /unlink, /ticket, /my yoki /new yuboring", 'Press /start', '/start bosing, sõng /status, /unlink, /ticket, /my yoki /new yuboring'],
  ['упоминание', "Hamkasbni belgilang: @shohruh_chat", 'Mention: @name', 'Hamkasbni belgilang: @shohruh_chat'],
  ['обратные кавычки', "`chmod +x push.sh` buyrug'ini ishga tushiring", 'Run the command', "`chmod +x push.sh` buyruğini işga tuşiring"],
  ['английские слова той же строки', 'Chrome brauzerida Shift tugmasini bosing, SHA va WhatsApp', 'Press Shift in Chrome, SHA and WhatsApp', 'Chrome brauzerida Shift tugmasini bosing, SHA va WhatsApp'],
  ['английское слово без учёта регистра', 'CHECKED belgisi chiqdi', 'The checked mark', 'CHECKED belgisi çiqdi'],
  ['без английской строки слово переводится', 'Chrome', '', 'Çrome'],
  ['chat это узбекское заимствование', 'Chat ochildi, chatda yozing, chat', 'Chat opened, write in the chat', 'Çat oçildi, çatda yozing, çat'],
  ['название с окончанием через апостроф', "Excel'da oching, Telegram'ga yuboring, Chrome’dagi sahifa", 'Open in Excel, send to Telegram, the Chrome page', "Excel'da oçing, Telegram'ga yuboring, Chrome'dagi sahifa"],
  ['название с окончанием через дефис', 'Chrome-da va Push-xabarnoma, push-shablon', 'Chrome and Push', 'Chrome-da va Push-xabarnoma, push-şablon'],
  ['название с окончанием слитно', 'Chromeda va Chromedagi', 'In Chrome', 'Chromeda va Chromedagi'],
  ["название на g и o с окончанием: основа целиком с апострофом", "blog'da o'qing, Go'da yozilgan", 'Read the blog, written in Go', "blog'da õqing, Go'da yozilgan"],
  ["узбекское слово, начало которого совпало с английским: to'lov, so'rov, go'yo", "To'lovga o'tish, so'rov, go'yo, do'kon", 'Go to pay, so do', 'Tõlovga õtiş, sõrov, gõyo, dõkon'],
  ["короткое английское слово строчными не защищает узбекское: to'da", "to'da", 'to', 'tõda'],
  ['кириллица не меняется', 'Привет, шахар', 'Hello', 'Привет, шахар'],
])('строка интерфейса: %s', (_, uz, en, expected) => {
  const out = toReformMessage(uz, en);
  expect(out).toBe(expected);
  // Повтор ничего не меняет.
  expect(toReformMessage(out, en)).toBe(out);
});

test('разбор ICU: текст веток доходит до обработчика, синтаксис нет', () => {
  const seen: string[] = [];
  const out = mapIcuText('A {n, plural, offset:1 =0 {b {x}} other {c <i>d</i>}} e }', (text) => (seen.push(text), text.toUpperCase()));
  expect(out).toBe('A {n, plural, offset:1 =0 {B {x}} other {C <i>D</i>}} E }');
  expect(seen.join('|')).not.toMatch(/plural|offset|other|=0|\bx\b|<i>/);
});

test('документ Markdown: код, адреса ссылок и английские слова остаются', () => {
  const english = englishWords(['Open Chrome and press Shift', 'WhatsApp']);
  const md = [
    "# Shoshilinch murojaat: qo'llanma",
    '',
    "Chrome brauzerini oching, «O'chirib qo'yish» tugmasini bosing. Fayl `messages/uz.json` va [sahifa](https://example.uz/shop/o'chirish).",
    '```sh',
    "pnpm check # o'chirish",
    '```',
    "| Ustun | Ma’lumot |",
    'WhatsApp va docs/guides/staff.uz.md, chat.',
  ].join('\r\n');
  const out = toReformMarkdown(md, english);
  expect(out.split('\r\n')).toEqual([
    '# Şoşilinç murojaat: qõllanma',
    '',
    "Chrome brauzerini oçing, «Õçirib qõyiş» tugmasini bosing. Fayl `messages/uz.json` va [sahifa](https://example.uz/shop/o'chirish).",
    '```sh',
    "pnpm check # o'chirish",
    '```',
    "| Ustun | Ma'lumot |",
    'WhatsApp va docs/guides/staff.uz.md, çat.',
  ]);
  expect(toReformMarkdown(out, english)).toBe(out);
});

test('глоссарий: меняется только столбец uz, остальное побайтно прежнее', () => {
  const csv = 'ru,uz,en,note\nобращение,murojaat,request,"не ""тикет"", не chiqish"\nотключить,o\'chirib qo\'yish,turn off,\nчат,"chat, yozishma",chat,\n';
  expect(toReformGlossaryCsv(csv)).toBe('ru,uz,en,note\nобращение,murojaat,request,"не ""тикет"", не chiqish"\nотключить,õçirib qõyiş,turn off,\nчат,"çat, yozişma",chat,\n');
});

test('проверка: строка в действующей записи названа, строка в новой нет', () => {
  const uz = new Map([['a.old', "O'chirish"], ['a.new', 'Õçiriş'], ['a.en', 'Chrome'], ['a.tutuq', 'Ma’lumot']]);
  const en = new Map([['a.old', 'Delete'], ['a.new', 'Delete'], ['a.en', 'Chrome'], ['a.tutuq', 'Data']]);
  expect(notReformed(uz, en)).toEqual(['a.old', 'a.tutuq']);
});

test('messages/uz.json записан в новой записи', () => {
  const uz = flatten(JSON.parse(readFileSync('messages/uz.json', 'utf8')));
  const en = flatten(JSON.parse(readFileSync('messages/en.json', 'utf8')));
  expect(notReformed(uz, en)).toEqual([]);
});
