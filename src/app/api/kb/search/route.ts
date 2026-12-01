import { handleKbSearchRequest } from '@/modules/hdk/api/kb-search-http';

// Поиск и подсказки по справке (веха K4, задача 3; ТЗ 18.11, KB-07, KB-65). zone=site отвечает посетителю без чтения
// сессии, zone=portal требует сессию клиента, zone=widget токен виджета. Схема, пределы и ответ без кеша: в
// handleKbSearchRequest.
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handleKbSearchRequest(request);
}
