import { handleVisitorMessages, hasVisitorToken } from '@/modules/hdh/api/visitor-http';
import { handleChatMessages } from '@/modules/hdt/api/chat-http';

// Онлайн-чат (ТЗ 19.16): GET - чат и сообщения после ?after= (догрузка по сигналу потока), POST - сообщение в чат.
// Сессия портала или токен виджета (веха C3, handleChatMessages); токен посетителя сайта (веха C4,
// handleVisitorMessages): при нём сессия портала и токен виджета не читаются.
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return hasVisitorToken(request) ? handleVisitorMessages(request) : handleChatMessages(request);
}

export function POST(request: Request): Promise<Response> {
  return hasVisitorToken(request) ? handleVisitorMessages(request) : handleChatMessages(request);
}
