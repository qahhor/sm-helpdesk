import { expect, test, vi } from 'vitest';
import { LOCALES } from '@/i18n/locales';
import { BOT_TEXT_KEYS, botText } from '@/modules/hdn/bot-text';
import { createTelegramBot } from '@/modules/hdn/telegram';
import { telegramUpdate } from '@/modules/hdn/telegram-update';

// Клиент Bot API, схема события и тексты бота (задача 16, решение 0018).

type Init = { body: string; method: string };
const okFetch = () => vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })));

test('клиент Bot API отправляет сообщение с кнопкой-ссылкой и не раскрывает токен в ошибке', async () => {
  const fetch = okFetch();
  const bot = createTelegramBot({ token: '123:secret-token', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org', fetch });
  await bot.sendMessage('777001', 'Привет', { linkButton: { text: 'Открыть портал', url: 'https://hub.smartup24.com/ru' } });
  const [url, init] = fetch.mock.calls[0] as unknown as [string, Init];
  expect(url).toBe('https://api.telegram.org/bot123:secret-token/sendMessage');
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body)).toMatchObject({
    chat_id: '777001',
    text: 'Привет',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть портал', url: 'https://hub.smartup24.com/ru' }]] },
  });
  const failing = createTelegramBot({
    token: '123:secret-token',
    secret: 's'.repeat(32),
    apiUrl: 'https://api.telegram.org',
    fetch: vi.fn<typeof globalThis.fetch>(async () => new Response('{"ok":false,"description":"Unauthorized"}', { status: 401 })),
  });
  const error = await failing.sendMessage('1', 'x').catch((e: Error) => e);
  expect(error).toBeInstanceOf(Error);
  expect(String((error as Error).message)).not.toContain('secret-token');
});

test('кнопки выбора уходят как кнопки с данными, имя бота запрашивается один раз', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify({ ok: true, result: { username: 'hub_bot', message_id: 1 } })));
  const bot = createTelegramBot({ token: '1:t', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org', fetch });
  await bot.sendMessage('1', 'Язык', { choices: [{ text: 'Русский', data: 'lang:ru' }, { text: 'English', data: 'lang:en' }] });
  expect(JSON.parse((fetch.mock.calls[0] as unknown as [string, Init])[1].body).reply_markup).toEqual({
    inline_keyboard: [[{ text: 'Русский', callback_data: 'lang:ru' }, { text: 'English', callback_data: 'lang:en' }]],
  });
  expect(await bot.getMe()).toEqual({ username: 'hub_bot' });
  expect(await bot.getMe()).toEqual({ username: 'hub_bot' });
  expect(fetch.mock.calls.filter((call) => String(call[0]).endsWith('/getMe'))).toHaveLength(1);
});

test('getMe отдаёт идентификатор бота и режим приватности в группах; fresh запрашивает снова (веха CA, CH-55)', async () => {
  let privacyOff = true;
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify({ ok: true, result: { id: 4242, is_bot: true, username: 'hub_bot', can_read_all_group_messages: privacyOff } })));
  const bot = createTelegramBot({ token: '1:t', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org', fetch });
  expect(await bot.getMe()).toEqual({ username: 'hub_bot', id: 4242, canReadAllGroupMessages: true });
  privacyOff = false;
  // Без fresh: запомненный ответ (имя бота для ссылок нужно часто).
  expect(await bot.getMe()).toEqual({ username: 'hub_bot', id: 4242, canReadAllGroupMessages: true });
  // Подключение и ежедневная проверка спрашивают Telegram заново.
  expect(await bot.getMe({ fresh: true })).toEqual({ username: 'hub_bot', id: 4242, canReadAllGroupMessages: false });
  expect(fetch.mock.calls.filter((call) => String(call[0]).endsWith('/getMe'))).toHaveLength(2);
});

test('getChatMember: статус бота в группе, неизвестный статус и сбой дают ошибку без токена (веха CA, CH-55)', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify({ ok: true, result: { status: 'administrator', user: { id: 4242 } } })));
  const bot = createTelegramBot({ token: '1:secret-token', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org', fetch });
  expect(await bot.getChatMember!('-1001', 4242)).toEqual({ status: 'administrator' });
  const [url, init] = fetch.mock.calls[0] as unknown as [string, Init];
  expect(url).toBe('https://api.telegram.org/bot1:secret-token/getChatMember');
  expect(JSON.parse(init.body)).toEqual({ chat_id: '-1001', user_id: 4242 });
  const odd = createTelegramBot({ token: '1:secret-token', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org', fetch: vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify({ ok: true, result: { status: 'owner' } }))) });
  await expect(odd.getChatMember!('-1001', 4242)).rejects.toMatchObject({ name: 'TelegramError' });
  const gone = createTelegramBot({ token: '1:secret-token', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org', fetch: vi.fn<typeof globalThis.fetch>(async () => new Response('{"ok":false,"description":"chat not found"}', { status: 400 })) });
  const error = await gone.getChatMember!('-1001', 4242).catch((e: Error) => e);
  expect(error).toMatchObject({ name: 'TelegramError', status: 400 });
  expect(String((error as Error).message)).not.toContain('secret-token');
});

test('вебхук ставится с секретом и только нужными видами событий', async () => {
  const fetch = okFetch();
  const bot = createTelegramBot({ token: '1:t', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org', fetch });
  await bot.setWebhook('https://hub.smartup24.com/api/webhooks/telegram', 's'.repeat(32));
  const [url, init] = fetch.mock.calls[0] as unknown as [string, Init];
  expect(url).toBe('https://api.telegram.org/bot1:t/setWebhook');
  expect(JSON.parse(init.body)).toEqual({
    url: 'https://hub.smartup24.com/api/webhooks/telegram',
    secret_token: 's'.repeat(32),
    allowed_updates: ['message', 'callback_query', 'my_chat_member'],
  });
});

test('секрет вебхука сравнивается целиком', () => {
  const bot = createTelegramBot({ token: '1:t', secret: 'a'.repeat(32), apiUrl: 'https://api.telegram.org', fetch: okFetch() });
  expect(bot.checkSecret('a'.repeat(32))).toBe(true);
  for (const wrong of [null, '', 'a'.repeat(31), `${'a'.repeat(32)}x`, 'b'.repeat(32)]) expect(bot.checkSecret(wrong)).toBe(false);
});

test('без токена бот выключен', () => {
  const bot = createTelegramBot({ apiUrl: 'https://api.telegram.org' });
  expect(bot.enabled).toBe(false);
  expect(bot.checkSecret('a'.repeat(32))).toBe(false);
});

test('сервис не ответил за 5 секунд: ошибка без токена', async () => {
  const bot = createTelegramBot({
    token: '1:secret-token',
    secret: 's'.repeat(32),
    apiUrl: 'https://api.telegram.org',
    fetch: vi.fn<typeof globalThis.fetch>(() => new Promise<Response>(() => {})),
    timeoutMs: 30,
  });
  const error = await bot.sendMessage('1', 'x').catch((e: Error) => e);
  expect(String((error as Error).message)).not.toContain('secret-token');
});

test('событие Telegram разбирается по схеме, лишнее отбрасывается', () => {
  const parsed = telegramUpdate.parse({
    update_id: 10,
    message: {
      message_id: 1,
      from: { id: 777001, is_bot: false, first_name: 'Алишер', language_code: 'uz' },
      chat: { id: 777001, type: 'private' },
      text: '/start abc',
      photo: [{}],
    },
  });
  expect(parsed.message).not.toHaveProperty('photo');
  expect(parsed.message?.from?.language_code).toBe('uz');
  expect(telegramUpdate.safeParse({ update_id: 'x' }).success).toBe(false);
  expect(
    telegramUpdate.safeParse({
      update_id: 1,
      message: { message_id: 1, from: { id: 1, is_bot: false, first_name: 'x' }, chat: { id: 1, type: 'private' }, text: 'я'.repeat(4097) },
    }).success,
  ).toBe(false);
  expect(
    telegramUpdate.safeParse({ update_id: 2, callback_query: { id: 'q', from: { id: 1, is_bot: false, first_name: 'x' }, data: 'x'.repeat(65) } }).success,
  ).toBe(false);
});

test('тексты бота есть на трёх языках и не содержат запрещённых слов', () => {
  for (const locale of LOCALES)
    for (const key of BOT_TEXT_KEYS) {
      const text = botText(locale, key, { name: 'Алишер', org: 'ACME', minutes: '10' });
      expect(text.length, `${locale} ${key}`).toBeGreaterThan(3);
      expect(text).not.toMatch(/Smartup ERP|\bdala\b|[{}]/i);
    }
});

test('настоящий Telegram принимает вебхук только на https; ложный Bot API на этой машине принимает любой адрес', () => {
  const real = createTelegramBot({ token: '1:t', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org' });
  expect(real.acceptsWebhook('https://hub.smartup24.com/api/webhooks/channels/k')).toBe(true);
  expect(real.acceptsWebhook('http://localhost:3000/api/webhooks/channels/k')).toBe(false);
  const mock = createTelegramBot({ token: '1:t', secret: 's'.repeat(32), apiUrl: 'http://localhost:3192' });
  expect(mock.acceptsWebhook('http://localhost:3100/api/webhooks/channels/k')).toBe(true);
});

test('настоящий Telegram не принимает кнопку-ссылку на эту машину: ссылка уходит текстом под сообщением (решение 0265)', async () => {
  const fetch = okFetch();
  const real = createTelegramBot({ token: '1:t', secret: 's'.repeat(32), apiUrl: 'https://api.telegram.org', fetch });
  await real.sendMessage('777001', 'Привяжите Telegram', { linkButton: { text: 'Привязать', url: 'http://localhost:3300/ru/settings#telegram' }, choiceRows: [[{ text: 'Да', data: 'y' }]] });
  const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, Init])[1].body);
  expect(body.text).toBe('Привяжите Telegram\n\nПривязать: http://localhost:3300/ru/settings#telegram');
  expect(body.reply_markup).toEqual({ inline_keyboard: [[{ text: 'Да', callback_data: 'y' }]] });
  // Ложный Bot API на этой машине и настоящий адрес портала: кнопка остаётся кнопкой.
  const mockFetch = okFetch();
  const mock = createTelegramBot({ token: '1:t', secret: 's'.repeat(32), apiUrl: 'http://localhost:3192', fetch: mockFetch });
  await mock.sendMessage('1', 'x', { linkButton: { text: 'Открыть', url: 'http://localhost:3100/ru' } });
  expect(JSON.parse((mockFetch.mock.calls[0] as unknown as [string, Init])[1].body).reply_markup).toEqual({ inline_keyboard: [[{ text: 'Открыть', url: 'http://localhost:3100/ru' }]] });
  expect(real.acceptsLinkButton('https://hub.smartup24.com/ru')).toBe(true);
  expect(real.acceptsLinkButton('http://127.0.0.1:3300/ru')).toBe(false);
});
