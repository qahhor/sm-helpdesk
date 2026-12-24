import 'server-only';
import { sql } from 'drizzle-orm';

// Часть одного снимка резервной описи. Поля соответствуют порядку в attachmentInventory.
export const mediaFiles = sql`
  select 'kb', space_id, media_id, storage_key, mime, size, sha256
    from hdk_media where scan_status = 'clean'
`;
