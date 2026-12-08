// Ложный Telegram Bot API для разработки и браузерных тестов (задача 16, решение 0018). Только локально.
//
// Принимает POST /bot<токен>/<метод> для методов getMe, getChatMember (веха CA), sendMessage, sendDocument, setWebhook, deleteWebhook,
// setMyCommands, answerCallbackQuery, getFile, getUpdates (веха C1), getWebhookInfo (веха C7: ежеминутная проверка
// очереди Telegram; адрес из setWebhook, очередь пустая, ошибок доставки нет), запоминает отправленные сообщения и
// отдаёт их по адресу GET /__sent (DELETE /__sent очищает список). Файл любого идентификатора отдаётся маленькой
// картинкой JPEG по адресу GET /file/bot<токен>/<путь>.
// Портал направляют сюда переменной TELEGRAM_API_URL=http://localhost:3192 (только на localhost).
//
// Запуск: pnpm dev:telegram
import { createServer } from 'node:http';

export const MOCK_TELEGRAM_PORT = Number(process.env.MOCK_TELEGRAM_PORT ?? 3192);
export const MOCK_BOT_USERNAME = 'smartup_hub_dev_bot';
/** Наименьший файл JPEG: начало и конец изображения. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

/** @typedef {{ chat_id: string; text: string; reply_markup?: unknown }} SentMessage */

/** @returns {import('node:http').Server} */
export function startMockTelegram(port = MOCK_TELEGRAM_PORT) {
  /** @type {SentMessage[]} */
  const sent = [];
  let messageId = 0;
  /** Адрес вебхука из последнего setWebhook (deleteWebhook очищает): его отдаёт getWebhookInfo. */
  let webhookUrl = '';
  const json = (/** @type {import('node:http').ServerResponse} */ res, /** @type {number} */ status, /** @type {unknown} */ body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/__sent') {
      if (req.method === 'DELETE') sent.length = 0;
      return json(res, 200, sent);
    }
    if (req.method === 'GET' && /^\/file\/bot[^/]+\//.test(url.pathname)) {
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': String(JPEG.byteLength) });
      return res.end(JPEG);
    }
    // Документ приходит формой: содержимое не разбирается, запоминается только факт отправки.
    if (req.method === 'POST' && /^\/bot[^/]+\/sendDocument$/.test(url.pathname)) {
      req.resume();
      req.on('end', () => {
        sent.push({ chat_id: 'document', text: '' });
        json(res, 200, { ok: true, result: { message_id: ++messageId } });
      });
      return;
    }
    const match = /^\/bot[^/]+\/(\w+)$/.exec(url.pathname);
    if (req.method !== 'POST' || !match) return json(res, 404, { ok: false, description: 'Not Found' });
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      /** @type {Record<string, unknown>} */
      let data = {};
      try {
        data = body ? JSON.parse(body) : {};
      } catch {
        return json(res, 400, { ok: false, description: 'Bad Request' });
      }
      switch (match[1]) {
        case 'getMe':
          // Режим приватности в группах включён (веха CA, CH-55): иначе портал не подключит бота.
          return json(res, 200, { ok: true, result: { id: 42, is_bot: true, first_name: 'Smartup Hub', username: MOCK_BOT_USERNAME, can_read_all_group_messages: false } });
        case 'getChatMember':
          // Бот в любой группе обычный участник, без прав администратора (веха CA, CH-55).
          return json(res, 200, { ok: true, result: { status: 'member', user: { id: 42, is_bot: true, first_name: 'Smartup Hub' } } });
        case 'sendMessage':
          sent.push({ chat_id: String(data.chat_id), text: String(data.text), reply_markup: data.reply_markup });
          return json(res, 200, { ok: true, result: { message_id: ++messageId } });
        case 'setWebhook':
          webhookUrl = typeof data.url === 'string' ? data.url : '';
          return json(res, 200, { ok: true, result: true });
        case 'deleteWebhook':
          webhookUrl = '';
          return json(res, 200, { ok: true, result: true });
        case 'getWebhookInfo':
          return json(res, 200, { ok: true, result: { url: webhookUrl, has_custom_certificate: false, pending_update_count: 0 } });
        case 'setMyCommands':
        case 'answerCallbackQuery':
          return json(res, 200, { ok: true, result: true });
        case 'getFile':
          return json(res, 200, { ok: true, result: { file_id: String(data.file_id), file_size: JPEG.byteLength, file_path: `photos/${String(data.file_id).replace(/[^A-Za-z0-9_-]/g, '')}.jpg` } });
        case 'getUpdates':
          return json(res, 200, { ok: true, result: [] });
        default:
          return json(res, 404, { ok: false, description: 'Not Found: method not found' });
      }
    });
  });
  server.listen(port, '127.0.0.1');
  return server;
}

if (import.meta.main) {
  startMockTelegram();
  console.log(`Ложный Telegram: http://localhost:${MOCK_TELEGRAM_PORT} (отправленное: /__sent)`);
}
