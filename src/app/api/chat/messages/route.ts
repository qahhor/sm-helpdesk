import { handleChatMessages } from '@/modules/hdt/api/chat-http';

// Онлайн-чат клиента (ТЗ 19.16, веха C3): GET - чат и сообщения после ?after= (догрузка по сигналу потока), POST -
// сообщение в чат. Сессия портала или токен виджета; проверки в handleChatMessages.
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handleChatMessages(request);
}

export function POST(request: Request): Promise<Response> {
  return handleChatMessages(request);
}
