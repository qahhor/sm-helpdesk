import { env } from '@/env';
import { exportTrend } from '@/modules/hdt/api/care-prevention';
import { FRESH_SIGN_IN_SEC, isFresh } from '@/modules/hdc/api';
import { canSeeCare } from '@/modules/hdt/api/client-care';
import { currentStaff } from '@/modules/hdu/api';

export async function POST(request: Request) {
  const staff = await currentStaff();
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.get('origin') !== env.HUB_URL || (site && site !== 'same-origin') ||
    !staff || !isFresh(staff, new Date(), FRESH_SIGN_IN_SEC) || !await canSeeCare(staff))
    return new Response(null, { status: 403 });
  return new Response(await exportTrend(staff), { headers: {
    'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'private, no-store',
    'Content-Disposition': 'attachment; filename="retention.csv"',
  } });
}
