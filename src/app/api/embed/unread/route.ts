import { handleEmbedUnread } from '@/modules/hdt/api/embed';

// Число непрочитанных уведомлений для значка приложения Smartup (план MOB1, задача 2). Токен виджета в заголовке,
// сессия портала не читается.
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handleEmbedUnread(request);
}
