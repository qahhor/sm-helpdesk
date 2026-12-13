import { handleVisitorVoice } from '@/modules/hdh/api/visitor-http';

// Голосовое посетителя в чате сайта после передачи сотруднику (план VC1, решение 0444). Токен посетителя.
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleVisitorVoice(request);
}
