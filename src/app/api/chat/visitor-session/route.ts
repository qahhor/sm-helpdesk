import { handleVisitorSession } from '@/modules/hdh/api/visitor-http';

// Начать чат посетителя сайта (ТЗ 19.16, веха C4): проверка "не робот" и предел частоты. Сессию портала не читает.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleVisitorSession(request);
}
