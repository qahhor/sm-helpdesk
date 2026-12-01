import { handleKbAnswerRequest } from '@/modules/hdk/api/answer-http';

// Ответ AI по справке (веха K4, задача 7; ТЗ 18.11, KB-14, KB-48). POST ставит вопрос, GET отдаёт состояние ответа по
// токену опроса. zone=site отвечает посетителю без чтения сессии, zone=portal требует сессию клиента, zone=widget токен
// виджета. Схема, проверка "не робот", пределы и ответ без кеша: в handleKbAnswerRequest.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleKbAnswerRequest(request);
}

export function GET(request: Request): Promise<Response> {
  return handleKbAnswerRequest(request);
}
