import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { orgTimeline } from '@/modules/hdh/api/timeline';
import { contactCommand } from '@/modules/hdt/api/contacts';
import { stageImport, runContactJobs, finishImport } from '@/modules/hdt/api/contact-jobs';
import type { StaffContext } from '@/modules/hdc/api';
import { dbRows } from './db';

// Только в отдельном дочернем процессе Playwright с одноразовой базой. Никаких маршрутов нагрузки в приложении.
function context(userId: string, staffRole: 'admin' | 'care'): StaffContext {
  return {
    actor: { type: 'staff', userId, staffRole }, user: { id: userId, name: 'CC1', email: '' },
    isLead: false, freshAuthAt: new Date()
  };
}
const p95 = (times: number[]) => Math.ceil(times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!);

async function main() {
  const env = process.env;
  if (!process.send || env.CC1_COMBINED !== '1' || env.COMPOSE_PROJECT_NAME !== 'hlpdsk_tmp_grp' ||
    !env.HUB_TEMP_PG_ID || !env.PG_PORT || !env.HUB_DB_NAME) throw Error('Temporary database required');
  for (const key of ['DATABASE_URL_APP', 'DATABASE_URL_AUTH', 'DATABASE_URL_SUPERUSER']) {
    const url = new URL(env[key]!);
    if (url.host !== '127.0.0.1:' + env.PG_PORT ||
      (key !== 'DATABASE_URL_SUPERUSER' && url.pathname !== '/' + env.HUB_DB_NAME)) throw Error('Unexpected database');
  }
  const stamp = randomUUID();
  const [org] = await dbRows<{ id: string }>(`insert into hdu_organizations(name,server_id,external_company_id)
    values ('CC1 combined',(select server_id from hdu_servers where code='mock'),$1) returning org_id id`, [stamp]);
  const orgId = org!.id;
  const [adminRow] = await dbRows<{ id: string }>(`select id from auth."user" where email=$1`, [process.argv[2]]);
  const admin = context(adminRow!.id, 'admin');
  const agents = await dbRows<{ id: string }>(`with staff as (
    insert into auth."user"(name,email,"emailVerified") select 'CC1 '||n, $1||n||'@smartup.example',true
    from generate_series(1,49) n returning id)
    insert into hdu_staff(user_id,role) select id,'care' from staff returning user_id id`, [stamp]);
  const [client] = await dbRows<{ id: string }>(`insert into auth."user"(name,email,"emailVerified")
    values ('Client',$1,false) returning id`, [stamp + '@smartup.example']);
  await dbRows("insert into hdu_memberships(org_id,user_id,role,source) values($1,$2,'client_user','smartup')", [orgId, client!.id]);
  await dbRows(`insert into hdc_settings(code,value) values ('cc1.enabled','true'),('cc1.org_ids',$1::jsonb),
    ('cc1.analysis','true'),('cc1.transcription','true') on conflict(code) do update set value=excluded.value`, [JSON.stringify([orgId])]);
  await dbRows(`insert into hdh_calls(account_id,external_call_id,direction,org_id,status,started_on,answered_on,ended_on,duration_s)
    select a.account_id,$1||n,'in',$2,'ended',ts,ts,ts+interval '1 second',1
    from hdh_accounts a cross join (select n, now()-n*interval '1 minute' ts from generate_series(1,100000) n) s
    where a.kind='pbx' and a.is_primary`, [stamp, orgId]);
  await dbRows('analyze hdh_calls');
  const [total] = await dbRows<{ n: number }>('select count(*)::int n from hdh_calls where org_id=$1', [orgId]);
  if (total?.n !== 100000 || agents.length !== 49) throw Error('Invalid profile');
  const people = await Promise.all(agents.map(async ({ id }) => {
    const ctx = context(id, 'care');
    const ref = await contactCommand(ctx, { kind: 'start', channel: 'phone', goal: 'help', orgId, commandId: randomUUID() });
    return { ctx, ref };
  }));
  const due = new Date(Date.now() + 86400000).toISOString();
  const csv = ['organization,contact,goal,due', ...Array(500).fill([orgId, client!.id, 'check', due].join(','))].join('\n');
  const plan = { name: 'CC1', goal: 'check', mode: 'manual', ids: [], limit: 1, team: [agents[0]!.id], due };
  const timeline: number[] = [], save: number[] = [];
  let running = true;
  process.once('message', () => { running = false; });
  process.once('disconnect', () => { running = false; });
  const start = performance.now();
  let begin!: () => void;
  const ready = new Promise<void>((resolve) => { begin = resolve; });
  async function prepare() {
    await ready;
    const submitted = performance.now();
    const id = randomUUID();
    for (let part = 0; part < 20; part++) await stageImport(admin, { plan, id, part, total: 10000, csv });
    await runContactJobs({ type: 'system', job: 'contact.process' });
    const draft = await finishImport(admin, id);
    const [saved] = await dbRows<{ n: number }>(`select jsonb_array_length(rules->'rows') n from hdt_campaigns
      where campaign_id=$1 and status='draft'`, [draft]);
    if (saved?.n !== 10000) throw Error('Incomplete campaign');
    return Math.ceil(performance.now() - submitted);
  }
  const [importMs] = await Promise.all([prepare(), Promise.all(people.map(async ({ ctx, ref }, index) => {
    await delay(index * 25);
    do {
      if (performance.now() - start > 150000) throw Error('Load duration exceeded');
      let t = performance.now();
      const page = await orgTimeline(ctx, orgId, {});
      timeline.push(performance.now() - t);
      if (page?.rows.length !== 20) throw Error('Incomplete timeline');
      t = performance.now();
      const saved = await contactCommand(ctx, { kind: 'save', ...ref, orgId, commandId: randomUUID(), checked: ['hello'], path: [] });
      ref.version = saved.version;
      save.push(performance.now() - t);
      if (save.length === 49) {
        begin();
        process.send?.({ ready: true });
      }
      await delay(1800);
    } while (running);
  }))]);
  const first = people[0]!;
  await contactCommand(first.ctx, {
    kind: 'finish', ...first.ref, orgId, commandId: randomUUID(), outcome: 'resolved',
    summary: 'CC1', progress: { path: ['yes', 'done'], feedback: 'confirmed', surveySkip: 'CC1', identityMethod: 'manual', checked: ['hello', 'identity', 'history', 'purpose', 'result', 'confirmation', 'followup', 'agreement'] }
  });
  const metrics = { contactId: first.ref.id, orgId, iterations: save.length, timeline: p95(timeline), save: p95(save), importMs };
  process.send(metrics, () => process.exit(0));
}
main().catch(error => { console.error(error); process.exit(1); });
