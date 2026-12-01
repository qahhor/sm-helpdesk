import { signedInKind, signedInName } from '@/modules/hdu/api';

// GET /api/me (веха K3, задача Б1; решение 14 плана K3): кто вошёл в этом браузере, для шапки открытой справки.
// Открытая страница собрана без сессии и лежит в кеше, имя подставляет браузер этим запросом. Ответ только самому
// человеку: private, no-store. Входа нет: { signedIn: false }. Входных данных у запроса нет; прав ответ не даёт,
// страницы кабинета и рабочего места проверяют сессию сами.
export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(): Promise<Response> {
  const kind = await signedInKind();
  const name = kind ? await signedInName() : null;
  if (!kind || name === null) return Response.json({ signedIn: false }, { headers: HEADERS });
  return Response.json({ signedIn: true, kind, name }, { headers: HEADERS });
}
