import 'server-only';
import { env } from '@/env';
import { isSameOriginJson, problemResponse, readLimited } from '@/modules/hdc/api';
import { currentClient, currentStaff } from '@/modules/hdu/api';
import { requestKbExport } from './exports';
import { hdkProblemResponse } from './problem';

const headers = { 'Cache-Control': 'private, no-store' };

export async function handleKbExportRequest(request: Request) {
  if (!isSameOriginJson(request, env.HUB_URL)) return problemResponse(403, 'forbidden', headers);
  const ctx = (await currentClient()) ?? (await currentStaff());
  if (!ctx) return problemResponse(401, 'unauthenticated', headers);
  const text = await readLimited(request, 4096);
  if (text === null) return problemResponse(413, 'too_large', headers);
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return problemResponse(400, 'invalid_input', headers);
  }
  try {
    return Response.json(await requestKbExport(ctx.actor, input), { status: 202, headers });
  } catch (error) {
    return hdkProblemResponse(error, headers);
  }
}
