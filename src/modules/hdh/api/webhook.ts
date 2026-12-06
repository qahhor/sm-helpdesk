import 'server-only';
import { receiveLegacyTelegramWebhook as legacy } from '../core/telegram-bridge';
import { receiveChannelWebhook as receive } from '../core/webhook';

// Модуль hdh, слой api: вебхук канала (ТЗ 19.16). Ключ из адреса проверяет слой core: любой ошибке один ответ 404.

export function receiveChannelWebhook(request: Request, key: string): Promise<Response> {
  return receive(request, key);
}

/** Переходный адрес /api/webhooks/telegram (веха C1, решение 2). */
export function receiveLegacyTelegramWebhook(request: Request): Promise<Response> {
  return legacy(request);
}
