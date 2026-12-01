import { handleSearchClick } from '@/modules/hdk/api/search-log';

// Отметка статьи, открытой из выдачи поиска по справке (веха K4, задача 4; решение 8 плана K4). Входа не требует и
// сессию не читает: в журнале поиска нет пользователя. Тип и размер тела, схема Zod и предел частоты: в handleSearchClick.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleSearchClick(request);
}
