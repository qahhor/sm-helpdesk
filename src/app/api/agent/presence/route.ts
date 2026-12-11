import { staffPresenceResponse } from '@/modules/hdt/api/workspace-http';
import { currentStaff } from '@/modules/hdu/api';

// Присутствие на странице обращения (FR-AG-12, решение 10; план IMP2, решение 3): POST - своя отметка и список
// коллег, GET ?number= - только список. Сессия сотрудника, запрос со своей страницы и Zod: в staffPresenceResponse.
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  return staffPresenceResponse(await currentStaff(), request);
}

export async function POST(request: Request): Promise<Response> {
  return staffPresenceResponse(await currentStaff(), request);
}
