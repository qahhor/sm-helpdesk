import { staffActivityResponse } from '@/modules/hdt/api/workspace-http';
import { touchStaffActivity } from '@/modules/hdu/api';

// Отметка действия сотрудника для срока бездействия 30 минут (план M9, решение 8; план IMP2, решение 3). Только POST
// JSON со своей страницы; сессию сотрудника проверяет touchStaffActivity, ответ { alive }.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return staffActivityResponse(request, touchStaffActivity);
}
