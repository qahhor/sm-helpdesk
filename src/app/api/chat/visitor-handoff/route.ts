import { handleVisitorHandoff } from '@/modules/hdh/api/visitor-http';

// "Нужен сотрудник" в чате на сайте (веха C4, CH-05): обращение в "Неопознанных" с историей. Токен посетителя.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleVisitorHandoff(request);
}
