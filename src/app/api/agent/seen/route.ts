import { staffSeenResponse } from '@/modules/hdt/api/workspace-http';
import { currentStaff } from '@/modules/hdu/api';

// Отметка "просмотрено" со страницы обращения (UX-A-15; план IMP2, решение 3). Только POST JSON со своей страницы;
// сессия сотрудника, схема и права: в staffSeenResponse.
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return staffSeenResponse(await currentStaff(), request);
}
