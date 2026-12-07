import { handleRecordingRequest } from '@/modules/hdh/api/recordings';

// Прослушивание записи звонка (ТЗ 19.16, CH-49, C-T11; веха C7, решение 0273): сотрудник линии при включённой записи
// получает 303 на ссылку АТС, каждое прослушивание в журнале аудита. Портал звук не скачивает и не проигрывает.
export const dynamic = 'force-dynamic';

export async function GET(request: Request, ctx: RouteContext<'/api/calls/[id]/recording'>): Promise<Response> {
  const { id } = await ctx.params;
  return handleRecordingRequest(request, id);
}
