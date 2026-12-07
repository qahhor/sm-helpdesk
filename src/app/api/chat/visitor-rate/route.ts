import { handleVisitorRate } from '@/modules/hdh/api/visitor-http';

// "Помогло" и "Не помогло" под ответом чат-бота на сайте (веха C4, CH-44). Токен посетителя.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleVisitorRate(request);
}
