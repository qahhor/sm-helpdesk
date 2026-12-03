import { handleEmbedHelpMedia } from '@/modules/hdk/api/widget-help';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, ctx: RouteContext<'/api/embed/help/[number]/media/[fileId]'>) {
  const { number, fileId } = await ctx.params;
  return handleEmbedHelpMedia(request, number, fileId);
}
