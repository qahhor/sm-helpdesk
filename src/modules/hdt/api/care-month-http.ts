import 'server-only';
import * as z from 'zod';
import { FeedIssue, feedKinds } from '../care-prevention';
import { checkFeed, publishFeed } from './care-feed';
import { env } from '@/env';
import { readLimitedBytes, type StaffContext } from '@/modules/hdc/api';
import { MAX_MONTH_BYTES } from '../care-month';
import { isHdtError } from '../error';
import { previewMonth, publishMonth, requireImporter } from './care-import';

const number = z
  .string()
  .regex(/^\d{1,5}$/)
  .transform(Number);
const fields = z.strictObject({
  mode: z.enum(['preview', 'publish']),
  period: z.string(),
  asOf: z.string(),
  source: z.string(),
  rows: number,
  linksCount: number,
  paidOpen: number,
  paidClose: number,
  renewalCount: z.union([number, z.literal('')]),
  portfolio: z.instanceof(File),
  links: z.instanceof(File),
  renewals: z.instanceof(File).optional(),
  digest: z.string().optional(),
  revision: number.optional(),
  restore: number.optional(),
  reason: z.string().optional(),
});
const response = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const bad = () => response({ code: 'invalid_input' }, 400);
const read = async (file: File) => new Uint8Array(await file.arrayBuffer());

const feedForm = z.strictObject({
  mode: z.enum(['preview','publish']), kind: z.enum(feedKinds), date: z.string(), count: number, source: z.string(),
  file: z.instanceof(File), digest: z.string().optional(), revision: number.optional(), reason: z.string().optional(),
});

export async function careMonthResponse(ctx: StaffContext | null, request: Request, feed = false) {
  const type = request.headers.get('content-type') ?? '';
  const site = request.headers.get('sec-fetch-site');
  if (
    !ctx ||
    request.method !== 'POST' ||
    request.headers.get('origin') !== env.HUB_URL ||
    (site !== null && site !== 'same-origin') ||
    !/^multipart\/form-data;/i.test(type)
  )
    return response({ code: 'forbidden' }, 403);
  try {
    requireImporter(ctx);
    // Ограничиваем тело до разбора multipart, затем отдельно проверяем сумму размеров файлов.
    const bytes = await readLimitedBytes(request, MAX_MONTH_BYTES + 16384);
    if (!bytes) return response({ code: 'size' }, 413);
    const form = await new Response(Buffer.from(bytes), { headers: { 'Content-Type': type } })
      .formData()
      .catch(() => null);
    if (!form) return bad();
    const record = Object.fromEntries(form);
    if ([...form.keys()].length !== Object.keys(record).length) return bad();
    if (feed) {
      const result = feedForm.safeParse(record);
      if (!result.success) return bad();
      const { file, count, date, source, kind, mode, digest, revision, reason } = result.data;
      if (file.size > MAX_MONTH_BYTES) return response({ code: 'size' }, 413);
      const packet = { file: await read(file), count, date, source, kind };
      if (mode === 'preview') return response(await checkFeed(ctx, packet));
      return response(await publishFeed(ctx, packet, { digest, revision, reason: reason ?? '' }));
    }
    const parsed = fields.safeParse(record);
    if (!parsed.success) return bad();
    const f = parsed.data;
    const renewalFile = f.renewals?.name ? f.renewals : undefined;
    if ((f.renewalCount !== '') !== !!renewalFile) return bad();
    const data = {
      period: f.period,
      source: f.source,
      asOf: f.asOf,
      portfolio: await read(f.portfolio),
      links: await read(f.links),
      renewals: renewalFile && (await read(renewalFile)),
      control: {
        rows: f.rows,
        links: f.linksCount,
        paidOpen: f.paidOpen,
        paidClose: f.paidClose,
        ...(f.renewalCount === '' ? {} : { renewals: f.renewalCount }),
      },
    };
    if (f.mode === 'preview') return response(await previewMonth(ctx, data));
    return response(
      await publishMonth(ctx, data, {
        digest: f.digest,
        revision: f.revision,
        restore: f.restore,
        reason: f.reason ?? '',
      }),
    );
  } catch (e) {
    if (e instanceof FeedIssue) return response({ code: 'bad_file', line: e.line, field: e.field }, 400);
    if (isHdtError(e)) {
      if (e.code === 'changed') return response({ code: e.code }, 409);
      if (e.code === 'stale_session' || e.code === 'forbidden') return response({ code: e.code }, 403);
      return bad();
    }
    return response({ code: 'failed' }, 500);
  }
}
