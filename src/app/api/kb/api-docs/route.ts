import { handleApiSpecUpload } from '@/modules/hdk/api/api-docs-http';

export const maxDuration = 120;

export function POST(request: Request): Promise<Response> {
  return handleApiSpecUpload(request);
}
