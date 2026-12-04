import 'server-only';
import { contentDisposition, problemResponse } from '@/modules/hdc/api';
import { currentClient, currentStaff } from '@/modules/hdu/api';
import { downloadKbExport, getKbExportStatus } from './export-access';

export async function handleExportRead(id: string, download: boolean) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const ctx = (await currentClient()) ?? (await currentStaff());
  if (!ctx) return problemResponse(401, 'unauthenticated', headers);
  if (download) {
    const result = await downloadKbExport(ctx.actor, id);
    return result ? new Response(result.body, { headers: {
      ...headers, 'Content-Type': result.mime, 'Content-Disposition': contentDisposition('attachment', result.filename), 'X-Content-Type-Options': 'nosniff',
    } }) : problemResponse(404, 'not_found', headers);
  }
  const result = await getKbExportStatus(ctx.actor, id);
  return result ? Response.json(result, { headers }) : problemResponse(404, 'not_found', headers);
}
