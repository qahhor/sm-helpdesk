import { callCardResponse } from '@/modules/hdh/api/call-card-http';
import { currentStaff } from '@/modules/hdu/api';

// Карточка звонка сотрудника линии (веха C6, CH-46; план IMP2, решение 3). Сессия сотрудника, запрос со своей
// страницы и роль линии: в callCardResponse.
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  return callCardResponse(await currentStaff(), request);
}
