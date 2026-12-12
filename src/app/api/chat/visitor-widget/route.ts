import { handleVisitorWidget } from '@/modules/hdh/api/visitor-http';

// Назначение чата сайта по ключу виджета для приветствия (план EXT1-3). Сессию портала не читает.
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handleVisitorWidget(request);
}
