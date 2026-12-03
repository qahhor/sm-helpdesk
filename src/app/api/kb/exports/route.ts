import { handleKbExportRequest } from '@/modules/hdk/api/export-http';

export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleKbExportRequest(request);
}
