import { z } from 'zod';
import { domainMayHaveCertificate } from '@/modules/hdk/api/public';

export const dynamic = 'force-dynamic';

const query = z.object({ domain: z.string().min(4).max(253) });

// Разрешение на сертификат домена базы (план HDK3, Д7; решение 0679). Спрашивает только Caddy изнутри сети Docker перед
// выпуском и продлением: 200 имени из таблицы доменов открытых баз, остальным 404. Снаружи адрес закрывает Caddyfile
// (/api/internal/*); второй слой здесь: запрос, прошедший через прокси, несёт X-Forwarded-For, свой вопрос Caddy нет.
export async function GET(request: Request): Promise<Response> {
  const headers = { 'Cache-Control': 'no-store' };
  if (request.headers.has('x-forwarded-for')) return new Response(null, { status: 404, headers });
  const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  const allowed = input.success && (await domainMayHaveCertificate(input.data.domain));
  return new Response(null, { status: allowed ? 200 : 404, headers });
}
