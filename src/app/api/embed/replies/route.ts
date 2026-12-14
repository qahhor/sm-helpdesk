import { handleEmbedReplies } from '@/modules/hdt/api/embed';

// Превью нового ответа у свёрнутой кнопки виджета (план GAP1, CR-2; решение 0521). Токен виджета в заголовке, сессия
// портала не читается.
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handleEmbedReplies(request);
}
