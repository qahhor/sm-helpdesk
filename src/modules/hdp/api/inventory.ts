import 'server-only';
import { sql } from 'drizzle-orm';
export const hdpInventory = {
  problems: sql`select problem_id id,'№'||number::text label,number::text dest,source_locale lang,owner_id owner,
    owner_id is null or workaround_solution_id is null gap,null::int impact,true editable,null::text signal,
    jsonb_build_array(status,internal_title,internal_description,module_id,workaround_solution_id,
      show_to_clients,kind,severity,source_locale,server_ids) revision
    from hdp_problems where closed_on is null and fixed_on is null and app.staff_role()='admin'`,
  notices: sql`select a.announcement_id id,a.kind label,null::text dest,a.source_locale lang,a.author_id owner,
    not coalesce(t.has_original,false) gap,null::int impact,true editable,null::text signal,
    jsonb_build_array(a.server_id,a.module_id,a.kind,a.audience,a.source_locale,a.starts_on,a.ends_on,a.problem_id,t.docs) revision
    from hdp_announcements a cross join lateral (
      select bool_or(locale=a.source_locale) has_original,
        jsonb_agg(jsonb_build_array(locale,title,body,is_machine,accepted_on) order by locale) docs
      from hdp_announcement_translations where announcement_id=a.announcement_id
    ) t where a.starts_on<=now() and a.ends_on>now() and app.staff_role()='admin'`,
  mailings: sql`select b.broadcast_id id,'№'||p.number::text label,p.number::text||'/broadcast/'||b.broadcast_id::text dest,
    b.source_locale lang,b.author_id owner,b.confirmed_on is null or b.failed_count>0 or b.delivered_count<b.recipients_count gap,
    null::int impact,true editable,case when b.delivered_count=0 then 'noneSent'
      when b.delivered_count<b.recipients_count then 'partSent' else 'allSent' end signal,
    jsonb_build_array(b.problem_id,b.kind,b.source_locale,b.body,b.machine,b.confirmed_on) revision
    from hdp_broadcasts b join hdp_problems p using(problem_id)
    where b.sent_on>=now()-interval '30 days' and b.sent_on<=now() and app.staff_role()='admin'`,
};
