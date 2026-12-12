import { discoveryResponse, publicSiteLlms } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

// llms.txt отдельной справки /sites/{code}/llms.txt (EXT1-4d, KX-2; решение 0347): её главная, разделы и статьи с
// "Коротко", без статей общей справки. Срок в кеше Cloudflare как у общего llms.txt.
export async function GET(_request: Request, { params }: RouteContext<'/sites/[code]/llms.txt'>) {
  const body = await publicSiteLlms((await params).code);
  if (body === null) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return discoveryResponse(body, 'text/plain', { edgeCache: true });
}
