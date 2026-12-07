import { handleVisitorTyping, hasVisitorToken } from '@/modules/hdh/api/visitor-http';
import { handleChatTyping } from '@/modules/hdt/api/chat-http';

// "Печатает" в онлайн-чате (ТЗ 19.16, CH-41). Сессия портала или токен виджета (веха C3); токен посетителя сайта (C4).
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return hasVisitorToken(request) ? handleVisitorTyping(request) : handleChatTyping(request);
}
