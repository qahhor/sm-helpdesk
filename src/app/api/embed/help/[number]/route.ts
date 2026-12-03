import { handleEmbedHelpArticle } from '@/modules/hdk/api/widget-help';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, ctx: RouteContext<'/api/embed/help/[number]'>) {
  return handleEmbedHelpArticle(request, (await ctx.params).number);
}
