import { receiveLegacyTelegramWebhook } from '@/modules/hdh/api/webhook';

// Переходный адрес вебхука клиентского бота Telegram (веха C1, план C1, решение 2). До подключения бота на экране
// "Каналы" событие разбирается по-старому (задача 16, решение 0018), после подключения записывается в общий приём
// каналов. Адрес удаляется в вехе C2.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return receiveLegacyTelegramWebhook(request);
}
