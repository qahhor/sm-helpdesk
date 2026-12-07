import { afterEach, expect, test } from 'vitest';
import { normalizePhone, parseTelegramUpdate, telegramAdapter } from '@/modules/hdh/adapters/telegram';
import { MemoryTelegramBot, setTelegramBotForTests } from '@/modules/hdn/telegram';

// Адаптер Telegram (веха C1, план C1, задача 2): обновление Bot API в общем виде, отправка и ответы Telegram.

const account = { accountId: '00000000-0000-7000-8000-000000000001', kind: 'telegram_bot' as const, name: '@hub', config: {}, secretRef: 'TELEGRAM_BOT_TOKEN', status: 'active' as const };
const from = { id: 501, is_bot: false, first_name: 'Ali', last_name: 'Valiyev', language_code: 'uz' };
const msg = (extra: Record<string, unknown>) => ({ update_id: 9001, message: { message_id: 77, from, chat: { id: 501, type: 'private' }, date: 1_765_000_000, ...extra } });

afterEach(() => setTelegramBotForTests(null));

test('текст, ответ на сообщение и время события', () => {
  const [ev] = parseTelegramUpdate(msg({ text: 'Не печатается чек', reply_to_message: { message_id: 70 } }));
  expect(ev).toMatchObject({
    externalEventId: '9001',
    externalMessageId: '77',
    threadExternalId: '501',
    threadKind: 'private',
    kind: 'text',
    text: 'Не печатается чек',
    replyToExternalId: '70',
    sender: { externalId: '501', displayName: 'Ali Valiyev', languageCode: 'uz' },
  });
  expect(ev?.occurredAt.getTime()).toBe(1_765_000_000_000);
  expect(telegramAdapter.eventId(msg({ text: 'x' }))).toBe('9001');
});

test('команда с именем бота и аргументом, неизвестный вид обновления и сообщение бота не принимаются', () => {
  expect(parseTelegramUpdate(msg({ text: '/status@hub_bot SUP-12' }))[0]).toMatchObject({ kind: 'command', command: { name: 'status', arg: 'SUP-12' } });
  expect(parseTelegramUpdate(msg({ text: '/start' }))[0]).toMatchObject({ kind: 'command', command: { name: 'start' } });
  expect(parseTelegramUpdate({ update_id: 1, edited_message: {} })).toEqual([]);
  expect(parseTelegramUpdate({ update_id: 2, message: { message_id: 1, from: { ...from, is_bot: true }, chat: { id: 1, type: 'private' }, date: 1, text: 'x' } })).toEqual([]);
  expect(telegramAdapter.eventId({ nothing: true })).toBeNull();
});

test('кнопка несёт данные и идентификатор ожидания, группа помечается группой', () => {
  const [ev] = parseTelegramUpdate({ update_id: 5, callback_query: { id: 'cb-1', from, data: 'i:major:abc', message: { message_id: 80, chat: { id: 501, type: 'private' } } } });
  expect(ev).toMatchObject({ kind: 'button', button: { data: 'i:major:abc' }, ackId: 'cb-1', threadExternalId: '501' });
  expect(parseTelegramUpdate({ update_id: 6, message: { message_id: 1, from, chat: { id: -100, type: 'supergroup' }, date: 1, text: 'x' } })[0]?.threadKind).toBe('group');
});

test('свой контакт даёт номер, чужой контакт номера не даёт (C-T4)', () => {
  expect(parseTelegramUpdate(msg({ contact: { phone_number: '998 90 123-45-67', user_id: 501 } }))[0]).toMatchObject({ kind: 'contact', sender: { phone: '+998901234567' } });
  const other = parseTelegramUpdate(msg({ contact: { phone_number: '+998901111111', user_id: 999 } }))[0];
  expect(other?.kind).toBe('contact');
  expect(other?.sender.phone).toBeUndefined();
  expect(normalizePhone('12')).toBeNull();
});

test('фото берётся самым крупным, голосовое и документ с подписью, пересылка с отправителем', () => {
  const photo = parseTelegramUpdate(msg({ caption: 'вот', photo: [{ file_id: 'small', width: 90, height: 90 }, { file_id: 'big', file_size: 2048, width: 1280, height: 960 }] }))[0];
  expect(photo).toMatchObject({ kind: 'file', text: 'вот', file: { externalFileId: 'big', mime: 'image/jpeg', size: 2048 } });
  expect(parseTelegramUpdate(msg({ voice: { file_id: 'v1', file_size: 900, mime_type: 'audio/ogg' } }))[0]).toMatchObject({ kind: 'voice', file: { externalFileId: 'v1', mime: 'audio/ogg' } });
  expect(parseTelegramUpdate(msg({ document: { file_id: 'd1', file_name: 'log.txt', mime_type: 'text/plain' } }))[0]).toMatchObject({ kind: 'file', file: { name: 'log.txt', mime: 'text/plain' } });
  const fwd = parseTelegramUpdate(msg({ text: '/start пересланное', forward_origin: { type: 'user', sender_user: { id: 700, is_bot: false, first_name: 'Dilnoza', username: 'dilnoza' } } }))[0];
  expect(fwd).toMatchObject({ kind: 'text', forwarded: { externalUserId: '700', name: '@dilnoza' } });
  expect(parseTelegramUpdate(msg({ text: 'x', forward_origin: { type: 'hidden_user', sender_user_name: 'Скрытый' } }))[0]?.forwarded).toEqual({ name: 'Скрытый' });
});

test('отправка: кнопки строками, ответ на сообщение, файлы документами; 429 и 403', async () => {
  const bot = new MemoryTelegramBot();
  setTelegramBotForTests(bot);
  const sent = await telegramAdapter.send(account, {
    threadExternalId: '501',
    text: 'Ответ',
    replyToExternalId: '77',
    buttons: [
      { text: 'Помогло', data: 'a:h:x' },
      { text: 'Нужен сотрудник', data: 'a:s:x' },
    ],
    files: [{ name: 'a.pdf', mime: 'application/pdf', data: new Uint8Array([1, 2]) }],
    idempotencyKey: 'k1',
  });
  expect(sent.kind).toBe('sent');
  expect(bot.sent[0]).toMatchObject({ chatId: '501', replyTo: 77, choiceRows: [[{ text: 'Помогло', data: 'a:h:x' }], [{ text: 'Нужен сотрудник', data: 'a:s:x' }]] });
  // Номер строки у кнопок (долг C1, решение 0262): кнопки одной строки идут рядом, без номера каждая своей строкой.
  await telegramAdapter.send(account, {
    threadExternalId: '502',
    text: 'Ответ',
    buttons: [
      { text: 'Помогло', data: 'a:h:y', row: 0 },
      { text: 'Не помогло', data: 'a:n:y', row: 0 },
      { text: 'Нужен сотрудник', data: 'a:s:y', row: 1 },
    ],
    idempotencyKey: 'k1b',
  });
  expect(bot.sent.at(-1)?.choiceRows).toEqual([
    [{ text: 'Помогло', data: 'a:h:y' }, { text: 'Не помогло', data: 'a:n:y' }],
    [{ text: 'Нужен сотрудник', data: 'a:s:y' }],
  ]);
  expect(bot.documents[0]).toMatchObject({ chatId: '501', name: 'a.pdf', size: 2 });
  bot.failNext(429, 4);
  expect(await telegramAdapter.send(account, { threadExternalId: '501', text: 'x', idempotencyKey: 'k2' })).toEqual({ kind: 'retry', retryAfterMs: 4000 });
  bot.failNext(403);
  expect(await telegramAdapter.send(account, { threadExternalId: '501', text: 'x', idempotencyKey: 'k3' })).toEqual({ kind: 'blocked', reason: 'bot_blocked' });
  await telegramAdapter.send(account, { threadExternalId: '501', text: 'Меню', keyboard: { rows: [[{ text: 'Новое обращение' }], [{ text: 'Поделиться номером', requestContact: true }]] }, idempotencyKey: 'k4' });
  expect(bot.sent.at(-1)).toMatchObject({ keyboard: [['Новое обращение'], [{ text: 'Поделиться номером', requestContact: true }]], keyboardPersistent: true });
});

test('файл скачивается до предела, больше предела не скачивается, кнопка снимает ожидание', async () => {
  const bot = new MemoryTelegramBot();
  setTelegramBotForTests(bot);
  bot.files.set('F', { path: 'photos/1.jpg', data: new Uint8Array(10) });
  expect((await telegramAdapter.fetchFile(account, 'F', 100))?.data.byteLength).toBe(10);
  expect(await telegramAdapter.fetchFile(account, 'F', 5)).toBeNull();
  expect(await telegramAdapter.fetchFile(account, 'missing', 5)).toBeNull();
  const [ev] = parseTelegramUpdate({ update_id: 5, callback_query: { id: 'cb-9', from, data: 'x' } });
  await telegramAdapter.ack?.(account, ev as NonNullable<typeof ev>);
  expect(bot.answered).toEqual(['cb-9']);
});

test('группа (веха C2): участие бота, упоминание, исходное сообщение для /ticket, перевод в супергруппу', () => {
  const chat = { id: -100500, type: 'supergroup', title: 'Клиент Б + Smartup' };
  const [joined] = parseTelegramUpdate({ update_id: 10, my_chat_member: { chat, from, date: 1_765_000_000, new_chat_member: { status: 'member', user: { id: 1, is_bot: true, first_name: 'hub' } } } });
  expect(joined).toMatchObject({ kind: 'membership', threadKind: 'group', threadExternalId: '-100500', membership: { status: 'member' }, chatTitle: 'Клиент Б + Smartup' });
  const [mention] = parseTelegramUpdate({ update_id: 11, message: { message_id: 5, from, chat, date: 1, text: '@Hub_Test_Bot помогите', entities: [{ type: 'mention', offset: 0, length: 13 }] } });
  expect(mention?.mentions).toEqual(['hub_test_bot']);
  const [command] = parseTelegramUpdate({ update_id: 12, message: { message_id: 6, from, chat, date: 1, text: '/ticket@hub_test_bot', reply_to_message: { message_id: 4, from: { id: 700, is_bot: false, first_name: 'Дилшод' }, caption: 'не печатает', photo: [{ file_id: 'p', width: 1, height: 1 }] } } });
  expect(command).toMatchObject({ kind: 'command', command: { name: 'ticket' }, replyToExternalId: '4', replied: { externalMessageId: '4', sender: { externalId: '700', isBot: false }, text: 'не печатает', file: { externalFileId: 'p' } } });
  expect(parseTelegramUpdate({ update_id: 13, message: { message_id: 7, from, chat, date: 1, migrate_to_chat_id: -100777 } })[0]).toMatchObject({ kind: 'migrate', migrateTo: '-100777' });
  expect(parseTelegramUpdate({ update_id: 14, my_chat_member: { chat: { id: 501, type: 'private' }, from, date: 1, new_chat_member: { status: 'kicked', user: { id: 1, is_bot: true, first_name: 'hub' } } } })).toEqual([]);
});

test('больше 100 элементов разметки: сообщение принимается, упоминание из первых 100 видно', () => {
  const chat = { id: -100500, type: 'supergroup', title: 'Клиент Б + Smartup' };
  const tags = Array.from({ length: 150 }, (_, i) => ({ type: 'hashtag', offset: 14 + i, length: 1 }));
  const [ev] = parseTelegramUpdate({ update_id: 15, message: { message_id: 8, from, chat, date: 1, text: '@hub_test_bot ' + '#'.repeat(150), entities: [{ type: 'mention', offset: 0, length: 13 }, ...tags] } });
  expect(ev).toMatchObject({ kind: 'text', mentions: ['hub_test_bot'] });
});

test('длинный ответ делится на части не длиннее 4096 единиц UTF-16 по границе строки, ничего не теряя', async () => {
  const bot = new MemoryTelegramBot();
  setTelegramBotForTests(bot);
  const lines = Array.from({ length: 120 }, (_, i) => `Шаг ${i + 1}: ${'текст '.repeat(8)}конец`);
  const text = `${lines.join('\n')}\n\nФайлы к ответу в портале`;
  expect(text.length).toBeGreaterThan(6000);
  expect(text.length).toBeLessThan(8192);
  const result = await telegramAdapter.send(account, {
    threadExternalId: '501',
    text,
    replyToExternalId: '77',
    link: { text: 'Открыть в портале', url: 'https://hub.example/ru/tickets/SUP-1' },
    files: [{ name: 'a.pdf', mime: 'application/pdf', data: new Uint8Array([1]) }],
    idempotencyKey: 'long-1',
  });
  expect(bot.sent).toHaveLength(2);
  expect(bot.sent.map((m) => m.text).join('')).toBe(text);
  for (const part of bot.sent) expect(part.text.length).toBeLessThanOrEqual(4096);
  // Деление по границе строки: первая часть кончается переводом строки, шаг не разорван.
  expect(bot.sent[0]?.text.endsWith('конец\n')).toBe(true);
  // Ответ на сообщение только у первой части, ссылка только у последней.
  expect(bot.sent[0]?.replyTo).toBe(77);
  expect(bot.sent[0]?.linkButton).toBeUndefined();
  expect(bot.sent[1]?.replyTo).toBeUndefined();
  expect(bot.sent[1]?.linkButton).toMatchObject({ text: 'Открыть в портале' });
  // Внешний id и файлы относятся к последней части: на неё клиент отвечает и под ней кнопки.
  expect(result).toEqual({ kind: 'sent', externalMessageId: String(bot.sent[1]?.messageId) });
  expect(bot.documents).toHaveLength(1);
});

test('деление не разрывает суррогатную пару; без строк делит по пробелу, без пробелов жёстко', async () => {
  const bot = new MemoryTelegramBot();
  setTelegramBotForTests(bot);
  const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
  const emoji = `${'a'.repeat(4095)}\u{1F600}${'b'.repeat(1904)}`;
  expect(emoji.length).toBe(6001);
  await telegramAdapter.send(account, { threadExternalId: '501', text: emoji, idempotencyKey: 'long-2' });
  expect(bot.sent.map((m) => m.text)).toEqual(['a'.repeat(4095), `\u{1F600}${'b'.repeat(1904)}`]);
  expect(bot.sent.some((m) => lone.test(m.text))).toBe(false);

  bot.sent.length = 0;
  const words = `${'слово '.repeat(1000)}всё`;
  await telegramAdapter.send(account, { threadExternalId: '501', text: words, idempotencyKey: 'long-3' });
  expect(bot.sent).toHaveLength(2);
  expect(bot.sent.map((m) => m.text).join('')).toBe(words);
  expect(bot.sent[0]?.text.endsWith('слово ')).toBe(true);
  expect(bot.sent[0]?.text.length).toBeLessThanOrEqual(4096);

  bot.sent.length = 0;
  await telegramAdapter.send(account, { threadExternalId: '501', text: 'Короткий ответ', idempotencyKey: 'long-4' });
  expect(bot.sent.map((m) => m.text)).toEqual(['Короткий ответ']);
});

test('повтор после сбоя на второй части не шлёт первую часть заново', async () => {
  class FailingSecond extends MemoryTelegramBot {
    calls = 0;
    override async sendMessage(...args: Parameters<MemoryTelegramBot['sendMessage']>) {
      this.calls += 1;
      if (this.calls === 2) this.failNext(429, 2);
      return super.sendMessage(...args);
    }
  }
  const bot = new FailingSecond();
  setTelegramBotForTests(bot);
  const text = `${'первая часть\n'.repeat(300)}${'вторая часть\n'.repeat(200)}`;
  const out = { threadExternalId: '501', text, replyToExternalId: '77', idempotencyKey: 'long-5' };
  expect(await telegramAdapter.send(account, out)).toEqual({ kind: 'retry', retryAfterMs: 2000 });
  expect(bot.sent).toHaveLength(1);
  const again = await telegramAdapter.send(account, out);
  expect(bot.sent).toHaveLength(2);
  expect(bot.sent.map((m) => m.text).join('')).toBe(text);
  expect(again).toEqual({ kind: 'sent', externalMessageId: String(bot.sent[1]?.messageId) });
  // Отправка завершена: тот же ключ с новым текстом начинает сначала (память о частях снята).
  await telegramAdapter.send(account, out);
  expect(bot.sent).toHaveLength(4);
});
