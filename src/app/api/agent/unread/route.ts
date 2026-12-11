import { staffUnreadResponse } from '@/modules/hdt/api/workspace-http';
import { currentStaff } from '@/modules/hdu/api';

// Число непрочитанных уведомлений сотрудника для колокольчика (решение 5 вехи M4; план IMP2, решение 3).
// Сессия сотрудника и запрос со своей страницы: в staffUnreadResponse.
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  return staffUnreadResponse(await currentStaff(), request);
}
