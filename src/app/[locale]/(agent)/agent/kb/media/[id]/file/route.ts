import { staffMediaFileResponse } from '@/modules/hdk/api/media';
import { currentStaff } from '@/modules/hdu/api';

// Изображение медиатеки для сотрудника (веха K1, задача 4; решение 0204): видимое ему по уровню 1 в пространстве
// загрузки или по видимой статье, только после проверки антивирусом. Поток с типом от портала, без угадывания типа.
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, ctx: RouteContext<'/[locale]/agent/kb/media/[id]/file'>): Promise<Response> {
  const { id } = await ctx.params;
  return staffMediaFileResponse(await currentStaff(), { mediaId: id });
}
