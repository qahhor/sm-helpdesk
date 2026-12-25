import { getEnv } from '@/env';
import { discoveryResponse, llmsIndex, publicHost, publicLlmsArticles, publicSectionLocations, publicSiteLlms } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

// llms.txt (веха K8; план IMP2, решение 9): по языкам главная справки, разделы и строка на каждую открытую статью со
// ссылкой на её Markdown и "Коротко". Только то, что видит посетитель. Срок в кеше Cloudflare как у страниц справки;
// на стенде (PUBLIC_INDEXING=false) ответ закрыт от индексации заголовком.
export async function GET() {
  const host = await publicHost();
  if (host.unknown) return new Response(null, { status: 404 });
  if (host.site) return discoveryResponse((await publicSiteLlms(host.site.code)) ?? '', 'text/plain', { edgeCache: true });
  const [sections, articles] = await Promise.all([publicSectionLocations(), publicLlmsArticles()]);
  return discoveryResponse(llmsIndex(getEnv().HUB_URL, { sections, articles }), 'text/plain', { edgeCache: true });
}
