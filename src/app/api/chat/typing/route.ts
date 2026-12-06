import { handleChatTyping } from '@/modules/hdt/api/chat-http';

// "Клиент печатает" в онлайн-чате (ТЗ 19.16, CH-41, веха C3). Сессия портала или токен виджета; проверки в handleChatTyping.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleChatTyping(request);
}
