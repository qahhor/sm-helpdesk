import 'server-only';
import { sql } from 'drizzle-orm';

// Часть одного снимка резервной описи. Поля соответствуют порядку в attachmentInventory.
export const ideaFiles = sql`
  select 'idea', org_id, attachment_id, storage_key, mime, size, sha256
    from hdi_attachments where scan_status = 'clean' and idea_id is not null
`;
