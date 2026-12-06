import { expect, test, vi } from 'vitest';
import { createTelegramBot, MemoryTelegramBot, TelegramError } from '@/modules/hdn/telegram';

// Клиент Bot API для переписки в боте (веха C1, план C1, решения 9 и 10): идентификатор отправленного сообщения,
// "слишком часто" с временем ожидания, ответ на сообщение, кнопки в несколько строк, клавиатура меню и кнопка
// "Поделиться номером", файлы, список команд меню.

type Init = { body: string | FormData; method: string };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const cfg = (fetch: typeof globalThis.fetch) => ({ token: '1:t', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org', fetch });

test('sendMessage возвращает идентификатор сообщения и отвечает на сообщение клиента', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => json({ ok: true, result: { message_id: 4242 } }));
  const bot = createTelegramBot(cfg(fetch));
  const sent = await bot.sendMessage('77', 'Ответ', { replyTo: 15, choiceRows: [[{ text: 'Работа остановлена', data: 'i:blocker' }], [{ text: 'Вопрос', data: 'i:question' }]] });
  expect(sent).toEqual({ messageId: 4242 });
  const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, Init])[1].body as string);
  expect(body.reply_parameters).toEqual({ message_id: 15, allow_sending_without_reply: true });
  expect(body.reply_markup).toEqual({
    inline_keyboard: [[{ text: 'Работа остановлена', callback_data: 'i:blocker' }], [{ text: 'Вопрос', callback_data: 'i:question' }]],
  });
});

test('клавиатура меню постоянная, кнопка номера просит контакт, клавиатуру можно убрать', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => json({ ok: true, result: { message_id: 1 } }));
  const bot = createTelegramBot(cfg(fetch));
  await bot.sendMessage('77', 'Меню', { keyboard: [['Новое обращение', 'Мои обращения'], [{ text: 'Поделиться номером', requestContact: true }]], keyboardPersistent: true });
  await bot.sendMessage('77', 'Готово', { removeKeyboard: true });
  const first = JSON.parse((fetch.mock.calls[0] as unknown as [string, Init])[1].body as string);
  expect(first.reply_markup).toEqual({
    keyboard: [[{ text: 'Новое обращение' }, { text: 'Мои обращения' }], [{ text: 'Поделиться номером', request_contact: true }]],
    resize_keyboard: true,
    is_persistent: true,
  });
  const second = JSON.parse((fetch.mock.calls[1] as unknown as [string, Init])[1].body as string);
  expect(second.reply_markup).toEqual({ remove_keyboard: true });
});

test('ответ 429 несёт время ожидания, 403 несёт код, токен не попадает в ошибку', async () => {
  const limited = createTelegramBot(cfg(vi.fn<typeof globalThis.fetch>(async () => json({ ok: false, error_code: 429, parameters: { retry_after: 7 } }, 429))));
  const error = (await limited.sendMessage('1', 'x').catch((e: unknown) => e)) as TelegramError;
  expect(error).toBeInstanceOf(TelegramError);
  expect(error.status).toBe(429);
  expect(error.retryAfterSec).toBe(7);
  expect(error.message).not.toContain('1:t');
  const blocked = createTelegramBot(cfg(vi.fn<typeof globalThis.fetch>(async () => json({ ok: false, error_code: 403 }, 403))));
  const denied = (await blocked.sendMessage('1', 'x').catch((e: unknown) => e)) as TelegramError;
  expect(denied.status).toBe(403);
  expect(denied.retryAfterSec).toBeNull();
});

test('файл скачивается по пути из getFile с пределом размера', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
    const url = String(input);
    if (url.endsWith('/getFile')) return json({ ok: true, result: { file_id: 'F', file_path: 'photos/a.jpg', file_size: 4 } });
    if (url === 'https://api.telegram.org/file/bot1:t/photos/a.jpg') return new Response(new Uint8Array([1, 2, 3, 4]));
    return json({ ok: false }, 404);
  });
  const bot = createTelegramBot(cfg(fetch));
  expect(await bot.getFile('F')).toEqual({ filePath: 'photos/a.jpg', fileSize: 4 });
  expect(Array.from((await bot.downloadFile('photos/a.jpg', 10)) ?? [])).toEqual([1, 2, 3, 4]);
  expect(await bot.downloadFile('photos/a.jpg', 3)).toBeNull();
});

test('документ уходит формой с именем файла и подписью, команды меню ставятся на язык', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => json({ ok: true, result: { message_id: 9 } }));
  const bot = createTelegramBot(cfg(fetch));
  const sent = await bot.sendDocument('77', { name: 'отчёт.pdf', mime: 'application/pdf', data: new Uint8Array([37, 80]) }, { caption: 'Файл к ответу', replyTo: 3 });
  expect(sent).toEqual({ messageId: 9 });
  const [url, init] = fetch.mock.calls[0] as unknown as [string, Init];
  expect(url).toBe('https://api.telegram.org/bot1:t/sendDocument');
  const form = init.body as FormData;
  expect(form.get('chat_id')).toBe('77');
  expect(form.get('caption')).toBe('Файл к ответу');
  expect((form.get('document') as File).name).toBe('отчёт.pdf');
  await bot.setMyCommands([{ command: 'new', description: 'Новое обращение' }], 'ru');
  const commands = JSON.parse((fetch.mock.calls[1] as unknown as [string, Init])[1].body as string);
  expect(commands).toEqual({ commands: [{ command: 'new', description: 'Новое обращение' }], language_code: 'ru' });
});

test('бот в памяти выдаёт идентификаторы по порядку и отказывает с временем ожидания', async () => {
  const bot = new MemoryTelegramBot();
  const a = await bot.sendMessage('1', 'a');
  const b = await bot.sendMessage('1', 'b');
  expect(b.messageId).toBe(a.messageId + 1);
  bot.failNext(429, 3);
  const error = (await bot.sendMessage('1', 'c').catch((e: unknown) => e)) as TelegramError;
  expect(error.retryAfterSec).toBe(3);
  bot.files.set('F', { path: 'docs/f.bin', data: new Uint8Array([5]) });
  expect(await bot.getFile('F')).toEqual({ filePath: 'docs/f.bin', fileSize: 1 });
  expect(Array.from((await bot.downloadFile('docs/f.bin', 5)) ?? [])).toEqual([5]);
});
