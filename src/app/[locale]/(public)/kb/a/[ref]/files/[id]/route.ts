import { publicArticleFileResponse } from '@/modules/hdk/api/public';

// Изображение статьи открытой справки (решение 7 плана K3; K-T3, K-I11): файл отдаётся, только если он упомянут в
// копии hdk_published этой статьи, видимой посетителю. Файл закрытой статьи, чужой файл и неверный адрес неразличимы:
// 404. Сессию обработчик не читает; заголовки кеша ответа задаёт поток Г (Г4).
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, ctx: RouteContext<'/[locale]/kb/a/[ref]/files/[id]'>): Promise<Response> {
  const { ref, id } = await ctx.params;
  return publicArticleFileResponse({ ref, fileId: id });
}
