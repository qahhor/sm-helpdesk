import { expect, test } from 'vitest';
import { repeatReport, decideRepeat } from '@/modules/hdt/api/repeats';
import { runClientDataRetention } from '@/modules/hdt/api/retention';
import { SYSTEM } from './helpers/kb-reader';
import { staffCtx } from './helpers/auth';
import { getQaMetrics } from '@/modules/hdt/api/qa';
import { searchReview } from '@/modules/hdk/api/content-review';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';
import { seedEverything } from './isolation/seed-everything';
import { inventorySources } from '@/app/[locale]/(agent)/agent/metrics/inventory-sources';
import { inventoryReport } from '@/modules/hdk/api/inventory-review';

test('MET1 P1. В итогах по сопутствующим материалам нет текстов или получателей', async () => {
  const f = await seedEverything();
  const { rows, errors } = await inventoryReport(staffCtx(f.adminStaff), inventorySources, {});
  expect(errors).toEqual([]);
  expect(rows.length).toBeGreaterThan(10);
  for (const r of rows) {
    expect(Object.keys(r).sort()).toEqual(['checked','critical','gaps','issue','kind','ready','total','unowned','unreviewed','working']);
    expect(r.gaps).toBeLessThanOrEqual(r.total);
  }
  const allowed = await inventoryReport(staffCtx(f.l1), inventorySources, {});
  expect(allowed.rows.some(r=>r.kind==='channel')).toBe(false);
});

import { materialReport, reviewMaterial, saveCatalog, apiReport, recheckApi, reviewOperation, saveScope, requiredCases } from '@/modules/hdk/api/review-policy';

test('MET1 P1. Проверяется только доступная редакция, усечённый импорт не даёт покрытия', async () => {
  const f = await seedEverything();
  const admin = staffCtx(f.adminStaff);
  const report = await materialReport(admin, {});
  const item = report.items.find(r => r.version);
  expect(item).toBeDefined();
  if (!item) return;
  const data = {version:item.version, fingerprint:item.fingerprint, reference:'5.12', checks:['passed','passed','passed','passed','passed']};
  await expect(reviewMaterial(admin, {...data, fingerprint:'0'.repeat(32)})).rejects.toThrow();
  await reviewMaterial(admin,data);
  expect((await materialReport(admin,{})).items.find(r => r.version===item.version)?.verdict).toBe('passed');
  const input = {space:item.space,service:'pilot',audience:'clients',expected:3,
    source:JSON.stringify({openapi:'3.0.1',info:{version:'1.0'},paths:{'/a':{get:{responses:{200:{description:'OK'}}},post:{responses:{201:{description:'Created'}}}}}})};
  await saveCatalog(admin,input);
  const api = await apiReport(admin,{locale:'ru'});
  expect(api.catalogs.find(c=>c.service==='pilot')?.complete).toBe(false);
  await saveCatalog(admin,{...input,expected:2,audience:'internal'});
  const id=(await apiReport(admin,{locale:item.locale})).selected!.id;
  const check={id,locale:item.locale,operation:'GET /a',section:'Загрузка',number:item.number,checks:Array(7).fill('passed')};
  await expect(reviewOperation(admin,{...check,operation:'DELETE /a'})).rejects.toThrow();
  await expect(reviewOperation(admin,{...check,checks:Array(7).fill('noBody')})).rejects.toThrow();
  await reviewOperation(admin,{...check,checks:check.checks.map((m,i)=>i===3?'noBody':m)});
  const apiRows=async()=> (await apiReport(admin,{id,locale:item.locale})).items;
  expect((await apiRows())[0]?.link?.verdict).toBe('passed');
  const evidence=await recheckApi(admin,{id,locale:item.locale,source:input.source});
  expect(evidence.items[0]?.article?.state).toBe('missing');
  await expect(recheckApi(admin,{id,locale:item.locale,source:input.source.replace('/a','/b')})).rejects.toMatchObject({code:'conflict'});
  await expect(recheckApi(staffCtx(f.l1),{id,locale:item.locale,source:input.source})).rejects.toMatchObject({code:'forbidden'});
  const source=`openapi: 3.1.0
info: { version: "1.2" }
paths:
  /a:
    get:
      responses:
        '200':
          description: OK
          content:
            application/json:
              schema:
                type: object
                properties: { count: { type: integer } }
              example: { count: private-value }
    delete:
      responses:
        '204': { description: OK }`;
  await saveCatalog(admin,{...input,expected:2,audience:'internal',source});
  const current=await apiReport(admin,{locale:item.locale});
  const cid=current.selected!.id;
  expect(await saveCatalog(admin,{...input,expected:2,audience:'internal',source})).toBe(cid);
  expect(current.selected!.complete).toBe(true);
  expect(current.items[0]?.quality?.issues[0]?.path).toBe('$.count');
  expect(JSON.stringify(current)).not.toContain('private-value');
  const stored=(await pools.root.query('select operations from hdk_api_catalogs where catalog_id=$1',[cid])).rows[0];
  expect(JSON.stringify(stored)).not.toContain('private-value');
  await reviewOperation(admin,{...check,id:cid});
  const checked=await apiReport(admin,{id:cid,locale:item.locale});
  expect(checked.items[0]?.link?.verdict).toBe('passed');
  expect(checked.items[0]?.ready).toBe(false);
  expect(checked.items[1]?.quality?.state).toBe('missing');
  await expect(apiReport(staffCtx(f.l1),{id:cid,locale:item.locale})).rejects.toMatchObject({code:'forbidden'});
  const process={moduleId:null,type:'question',title:'Эскалация'};
  await saveScope(admin,{space:item.space,languages:['en'],processes:[process,process]});
  expect(await requiredCases(admin)).toEqual([process]);
  const db=await pools.root.connect();
  try{
    await db.query('begin');
    await db.query('set local session_replication_role = replica');
    await db.query("update hdk_published set title=title || ' 2' where version_id=$1",[item.version]);
    await db.query('commit');
  }finally{
    await db.query('rollback');
    db.release();
  }
  expect((await apiRows())[0]?.link).toBeUndefined();
  expect((await materialReport(admin,{})).items.find(r=>r.version===item.version)?.verdict).toBe('pending');
  await expect(reviewMaterial(admin,data)).rejects.toMatchObject({code:'conflict'});
});

test('MET1 P1. Первое решение, окно 168 часов, разбор, повторное открытие и права', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.care);
  const ticket = f.tickets.aOrg.ticketId;
  const now = new Date('2026-11-22T04:00:00Z');
  const input = { period: 'custom', from: '2026-11-02', to: '2026-11-03' };
  const db = await pools.root.connect();
  try {
    await db.query('begin');
    await db.query('set local session_replication_role = replica');
    await db.query(`insert into hdt_ticket_events (ticket_id, org_id, kind, actor_type, payload, created_on)
      values ($1,$2,'status','staff','{"to":"resolved","resolution":"solved"}','2026-11-03 06:00Z'),
             ($1,$2,'status','client','{"from":"resolved","to":"in_progress"}','2026-11-03 08:00Z'),
             ($1,$2,'status','staff','{"to":"resolved","resolution":"solved"}','2026-11-04 06:00Z')`, [ticket, f.orgA.orgId]);
    await db.query(`insert into hdt_tickets (org_id, author_id, type, impact, priority, title, description, locale, source, created_on)
      select $1, $2, 'question','minor','p3','Проверка','Проверка','ru','portal','2026-11-10 06:00Z'::timestamptz + s * interval '1 second'
      from generate_series(0,1) s`, [f.orgA.orgId, f.aUser.userId]);
    await db.query(`insert into hdt_ticket_events (ticket_id, org_id, kind, actor_type, payload, created_on)
      values ($1,$2,'status','staff','{"to":"resolved","resolution":"solved"}','2026-11-04 06:00Z')`,
      [f.tickets.aPrivate.ticketId, f.orgA.orgId]);
    await db.query('commit');
  } finally {
    await db.query('rollback');
    db.release();
  }
  await expect(repeatReport(staffCtx(f.l1), input, now)).rejects.toMatchObject({ code: 'forbidden' });
  const report = await repeatReport(ctx, input, now);
  expect(report.stats).toMatchObject({ awaiting: 1, eligible: 1, reopened: 1, repeated: 0 });
  expect(report.items).toHaveLength(1);
  const following = await repeatReport(ctx, { ...input, from:'2026-11-04', to:'2026-11-04' }, now);
  expect(following.items.map(r=>r.ticket)).toEqual([f.tickets.aPrivate.ticketId]);
  const args = { ticket, next: report.items[0]!.next!, verdict: 'same' };
  await expect(decideRepeat(staffCtx(f.l1), args, now)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(decideRepeat(ctx, { ...args, next: f.tickets.aPrivate.ticketId }, now)).rejects.toThrow();
  await decideRepeat(ctx, args, now);
  expect((await getQaMetrics(ctx, { ...input, sample: 'repeat' }, now)).canReview).toBe(true);
  expect((await getQaMetrics(staffCtx(f.l1), { ...input, sample: 'baseline' }, now)).sample).toEqual([]);
  await pools.root.query(`insert into hdk_search_log(query_clean,locale,actor_kind,zone,results_count)
    values ('пример','ru','public','site',2)`);
  expect(await searchReview(ctx, {from: new Date(Date.now()-60000),to:new Date(Date.now()+60000)}))
    .toMatchObject([{ ignored:0, observed:0 }]);
  expect((await repeatReport(ctx, input, now)).stats).toMatchObject({ awaiting: 0, repeated: 1, tickets: 1 });
  await decideRepeat(ctx, { ...args, verdict: 'different' }, now);
  expect((await repeatReport(ctx, input, now)).stats.repeated).toBe(0);
  expect((await repeatReport(ctx, input, new Date('2026-11-10T05:59Z'))).stats.fresh).toBe(1);
  const count=async()=> (await pools.root.query('select 1 from hdt_repeat_reviews where ticket_id=$1',[ticket])).rowCount;
  const expires=Date.parse('2026-11-10T06:00Z')+90*86400000;
  await runClientDataRetention(SYSTEM,new Date(expires-1));
  expect(await count()).toBe(1);
  await runClientDataRetention(SYSTEM,new Date(expires));
  expect(await count()).toBe(0);
  expect((await repeatReport(ctx,input,new Date(expires))).stats.available).toBe(false);
  await decideRepeat(ctx,args,now);
  await pools.root.query('delete from hdt_tickets where ticket_id=$1', [args.next]);
  expect((await pools.root.query('select 1 from hdt_repeat_reviews where ticket_id=$1', [ticket])).rows).toEqual([]);
});
