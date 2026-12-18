import 'server-only';
import { sql } from 'drizzle-orm';
export const hdhInventory = {
  channel: sql`select template_id id,name label,null::text dest,locale lang,null::uuid owner,
    lower(status)<>'approved' or btrim(body)='' gap,null::int impact,true editable,null::text signal,
    jsonb_build_array(account_id,name,locale,category,status,body,variables) revision
    from hdh_wa_templates where app.staff_role()='admin'`,
};
