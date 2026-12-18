import 'server-only';
import { sql } from 'drizzle-orm';
export const hdrInventory = {
  playbooks: sql`select playbook_id id,ticket_type label,null::text dest,null::text lang,owner_id owner,
    btrim(body)='' gap,null::int impact,true editable,null::text signal,
    jsonb_build_array(module_id,ticket_type,body) revision from hdr_l1_playbooks where app.staff_role()='admin'`,
  replies: sql`select template_id id,shortcut label,template_id::text dest,null::text lang,null::uuid owner,
    coalesce(btrim(body->>'ru'),'')='' gap,null::int impact,true editable,null::text signal,
    jsonb_build_array(shortcut,title,module_id,body) revision from hdr_reply_templates
    where is_enabled and app.staff_role()='admin'`,
};
