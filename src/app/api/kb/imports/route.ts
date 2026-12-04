import { handleKbImportRequest } from '@/modules/hdk/api/import-http';

export const maxDuration = 120;

export function POST(request: Request): Promise<Response> {
  return handleKbImportRequest(request);
}
