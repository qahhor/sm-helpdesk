import 'server-only';
import { receiveChannelWebhook as receive } from '../core/webhook';

// Модуль hdh, слой api: вебхук канала (ТЗ 19.16). Ключ из адреса проверяет слой core: любой ошибке один ответ 404.

export function receiveChannelWebhook(request: Request, key: string): Promise<Response> {
  return receive(request, key);
}

