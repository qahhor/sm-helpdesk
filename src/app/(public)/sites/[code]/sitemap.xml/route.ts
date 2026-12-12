import { discoveryResponse, publicSiteSitemap } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

// Карта отдельной справки /sites/{code}/sitemap.xml (EXT1-4d, KX-2; решение 0347): главная справки на каждом языке,
// её разделы и статьи. Справки нет или она не видна посетителю: 404, как у адреса, которого нет.
export async function GET(_request: Request, { params }: RouteContext<'/sites/[code]/sitemap.xml'>) {
  const body = await publicSiteSitemap((await params).code);
  if (body === null) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return discoveryResponse(body, 'application/xml');
}
