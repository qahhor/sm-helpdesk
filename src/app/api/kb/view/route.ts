import { handleArticleViewBeacon } from '@/modules/hdk/api/article-metrics';

// Сигнал просмотра статьи открытой справки (веха K8, KB-53; план K8-2, решение 3). Входа не требует и сессию не читает:
// в строке просмотра нет пользователя. Тип и размер тела, схема Zod, роботы и пределы частоты: в handleArticleViewBeacon.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleArticleViewBeacon(request);
}
