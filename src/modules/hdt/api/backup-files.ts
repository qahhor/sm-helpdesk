import 'server-only';
import { sql } from 'drizzle-orm';

// Часть одного снимка резервной описи. Поля соответствуют порядку в attachmentInventory.
export const ticketFiles = sql`
  select 'ticket', org_id, attachment_id, storage_key, mime, size, sha256
    from hdt_attachments where scan_status = 'clean' and ticket_id is not null
`;
