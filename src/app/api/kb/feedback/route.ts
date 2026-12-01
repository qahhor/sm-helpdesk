import { handlePublicFeedback } from '@/modules/hdk/api/feedback';

// Оценка статьи посетителем открытой справки (веха K3, задача В1; KB-03, KB-62). Входа не требует и сессию не читает:
// строка всегда от актора public, читателя задаёт отпечаток адреса и браузера. Проверки в handlePublicFeedback.
// Оценку ответа AI веха K4 добавляет сюда отдельной веткой схемы запроса (стык плана K3).
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handlePublicFeedback(request);
}

/** Другой метод: 405 от того же обработчика. */
export function GET(request: Request): Promise<Response> {
  return handlePublicFeedback(request);
}
