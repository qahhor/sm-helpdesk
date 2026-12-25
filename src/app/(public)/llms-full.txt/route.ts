import { discoveryResponse, publicHost, publicLlmsFull } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

// llms-full.txt (план IMP2, решение 9; находка P2-11 оценки 11.12.2026): тексты всех открытых статей в Markdown, как их
// отдаёт маршрут .md статьи. Только копии, видимые посетителю, без машинного перевода. Срок в кеше Cloudflare как у
// llms.txt; на стенде ответ закрыт от индексации заголовком.
export async function GET() {
  // Полный текст только у общей справки портала (план HDK3, Д5).
  const host = await publicHost();
  if (host.unknown || host.site) return new Response(null, { status: 404 });
  return discoveryResponse(await publicLlmsFull(), 'text/plain', { edgeCache: true });
}
