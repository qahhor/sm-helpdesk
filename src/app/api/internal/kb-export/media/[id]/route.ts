import { getStorage, StorageObjectMissingError } from '@/modules/hdc/api';
import { printMediaResponse } from '@/modules/hdk/api/export-print-media';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return printMediaResponse(request, id, async (key) => {
    try {
      return (await getStorage().stream(key)).body;
    } catch (error) {
      if (error instanceof StorageObjectMissingError) return null;
      throw error;
    }
  });
}
