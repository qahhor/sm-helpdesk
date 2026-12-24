import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import * as z from 'zod';
import { env } from '@/env';
import { LOCALES } from '@/i18n/locales';
import { PALETTE_MAX, paletteKinds, paletteSearchable } from '@/lib/palette';
import { searchFeatures } from '@/lib/search-features';
import { consumeRateLimit, isSameOriginJson, rateKey, readLimited } from '@/modules/hdc/api';
import { HUMAN_STAFF_ROLES, type StaffContext } from '@/modules/hdu/api';
import { collectPalette } from './collect';
import { paletteSources } from './sources';

const input = z.strictObject({
  q: z.string().max(PALETTE_MAX).trim().refine(paletteSearchable),
  locale: z.enum(LOCALES),
  original: z.boolean().optional(),
  page: z.strictObject({
    kind: z.enum(paletteKinds),
    after: z.string().max(140).regex(/^[\w.:-]{1,80}~[\w-]{43}$/).optional(),
  }).optional(),
});

// Продолжение полного списка нельзя перенести в чужую сессию, группу или запрос.
// Каждый вызов API всё равно заново проверяет видимость карточек.
function signedCursor(ctx: StaffContext, query: z.infer<typeof input>, after: string) {
  const key = createHmac('sha256', env.BETTER_AUTH_SECRET).update('hub:palette:v1').digest();
  const scope = [ctx.actor.userId, ctx.actor.staffRole, query.locale, query.q, query.page?.kind,
    query.original ?? false, env.SEARCH_PROVIDER, env.SEARCH_EXTENDED_INDEX, after];
  return after + '~' + createHmac('sha256', key).update(JSON.stringify(scope)).digest('base64url');
}

const response = (status: number, result: unknown = {}, retry?: number) => Response.json(result, {
  status, headers: { 'Cache-Control': 'private, no-store', ...(retry ? { 'Retry-After': String(retry) } : {}) },
});

export async function paletteResponse(ctx: StaffContext | null, request: Request) {
  if (!ctx) return response(401);
  if (!searchFeatures.palette || ctx.actor.type !== 'staff' || !HUMAN_STAFF_ROLES.includes(ctx.actor.staffRole)
      || request.method !== 'POST' || request.headers.has('authorization') || !isSameOriginJson(request, env.HUB_URL)) {
    return response(403);
  }
  const body = await readLimited(request, 2048);
  if (body === null) return response(413);
  let parsed;
  try {
    parsed = input.safeParse(JSON.parse(body));
  } catch {
    return response(400);
  }
  if (!parsed.success) return response(400);
  const query = parsed.data;
  if (query.page?.after) {
    const [after] = query.page.after.split('~');
    if (!after || !timingSafeEqual(Buffer.from(query.page.after), Buffer.from(signedCursor(ctx, query, after)))) {
      return response(400);
    }
    query.page.after = after;
  }
  try {
    const limit = await consumeRateLimit(rateKey('palette:user', ctx.actor.userId), { limit: 60, windowSec: 60 });
    if (!limit.allowed) return response(429, {}, limit.retryAfterSec);
    const sources = paletteSources(ctx, query);
    const groups = await collectPalette(sources, request.signal, !!query.page);
    for (const group of groups) if (group.next) group.next = signedCursor(ctx, query, group.next);
    return response(200, { groups });
  } catch {
    return response(503);
  }
}
