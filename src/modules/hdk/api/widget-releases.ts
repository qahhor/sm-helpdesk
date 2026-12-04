import 'server-only';
import * as z from 'zod';
import { withEmbedRequest } from '@/modules/hdu/api/embed';
import { problemResponse } from '@/modules/hdc/api';
import { LOCALES } from '@/i18n/locales';
import { clientReleaseInput } from '../core/release-reader';
import { clientRelease, clientReleases, setReleaseSubscription, unreadReleaseCount } from './release-reader';

const query = z.strictObject({ locale: z.enum(LOCALES).default('ru'), count: z.literal('1').optional() });
const action = z.discriminatedUnion('action', [
  clientReleaseInput.extend({ action: z.literal('open') }),
  z.strictObject({ action: z.literal('subscribe'), subscribed: z.boolean() }),
]);

export function handleWidgetReleases(request: Request) {
  return withEmbedRequest(request, async (ctx, body) => {
    if (request.method === 'GET') {
      const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
      if (!parsed.success) return problemResponse(400, 'invalid_input');
      if (parsed.data.count) return Response.json({ unread: await unreadReleaseCount(ctx) });
      return Response.json(await clientReleases(ctx, { locale: parsed.data.locale }));
    }
    const parsed = action.safeParse(body);
    if (!parsed.success) return problemResponse(400, 'invalid_input');
    if (parsed.data.action === 'subscribe') {
      await setReleaseSubscription(ctx, { subscribed: parsed.data.subscribed });
      return Response.json({ subscribed: parsed.data.subscribed });
    }
    const { version, locale, module } = parsed.data;
    const release = await clientRelease(ctx, { version, locale, module });
    return release ? Response.json({ release }) : problemResponse(404, 'not_found');
  });
}
