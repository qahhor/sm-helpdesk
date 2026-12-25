import { publicHost } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

// Какая база стоит за доменом запроса (план HDK3, Д3): по этому ответу кнопка "Проверить" узнаёт, что домен довёл до
// портала. Отдаёт только код открытой базы, который и так виден в её адресе.
export async function GET(): Promise<Response> {
  const { site } = await publicHost();
  return Response.json({ site: site?.code ?? null }, { status: site ? 200 : 404, headers: { 'Cache-Control': 'no-store' } });
}
