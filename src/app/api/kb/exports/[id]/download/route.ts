import { handleExportRead } from '@/modules/hdk/api/export-read-http';

export async function GET(_: Request, context: RouteContext<'/api/kb/exports/[id]/download'>) {
  return handleExportRead((await context.params).id, true);
}
