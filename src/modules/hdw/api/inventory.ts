import 'server-only';
import { sql } from 'drizzle-orm';
export const hdwInventory = {
  macros: sql`select macro_id id,name label,macro_id::text dest,null::text lang,null::uuid owner,
    actions='[]'::jsonb gap,null::int impact,true editable,null::text signal,
    jsonb_build_array(name,actions) revision from hdw_macros where is_enabled and app.staff_role()='admin'`,
};
