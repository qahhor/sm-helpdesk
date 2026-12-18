import { expect, test } from 'vitest';
import { apiComparison, chooseReleasePair, draftApiRisks } from '@/modules/hdk/api/api-comparison';
import { materialReport, reviewOperation, saveCatalog } from '@/modules/hdk/api/review-policy';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedEverything } from './isolation/seed-everything';

test('MET1. Версии одного сервиса, обе стороны связи, устаревание и редакция выпуска', async () => {
  const f=await seedEverything();
  const ctx=staffCtx(f.adminStaff), agent=staffCtx(f.l1);
  const item=(await materialReport(ctx,{})).items.find(i=>i.version)!;
  const source=(version:string)=>JSON.stringify({openapi:'3.1.0',info:{version},paths:{'/stock':{get:{
    responses:{200:{description:'OK',content:{'application/json':{
      schema:{type:version==='1'?'integer':'string'},example:'sensitive-example',
    }}}},
  }}}});
  const input={space:item.space,service:'stock',audience:'internal',expected:1,source:source('1')};
  const base=await saveCatalog(ctx,input);
  const partial=await saveCatalog(ctx,{...input,expected:2,source:source('2')});
  const target=await saveCatalog(ctx,{...input,source:source('2')});
  const foreign=await saveCatalog(ctx,{...input,audience:'clients'});
  expect((await apiComparison(ctx,{target:partial})).status).toBe('incomplete');
  expect((await apiComparison(ctx,{target:base})).status).toBe('first');
  await expect(apiComparison(ctx,{base:foreign,target})).rejects.toThrow();
  await expect(apiComparison(agent,{base,target})).rejects.toThrow();
  const link={operation:'GET /stock',number:item.number,section:'Остатки',locale:item.locale,checks:Array(7).fill('passed')};
  await reviewOperation(ctx,{...link,id:base});
  const read=()=>apiComparison(ctx,{target});
  const report=await read();
  expect(report.base?.id).toBe(base);
  expect(report.rows[0]).toMatchObject({risk:'breaking',articles:[{origin:'before',number:item.number}],docRisk:true});
  expect(JSON.stringify(report)).not.toContain('sensitive-example');
  await reviewOperation(ctx,{...link,id:target});
  expect((await read()).rows[0]?.articles).toMatchObject([{origin:'both',valid:true}]);
  const stored=await pools.root.query('select profiles from hdk_api_profiles where catalog_id=$1',[base]);
  expect(JSON.stringify(stored.rows[0])).not.toContain('sensitive-example');
  await pools.root.query('delete from hdk_api_profiles where catalog_id=$1',[base]);
  expect((await read()).status).toBe('legacy');
  expect(await saveCatalog(ctx,input)).toBe(base);
  expect((await read()).status).toBe('ready');
  const {rows:[r]}=await pools.root.query(`insert into hdk_releases(version,released_at,audience)
    values ('5.16',current_date,'clients') returning release_id as id,revision`);
  const pair={release:r.id,revision:r.revision,base,target,active:true};
  await expect(chooseReleasePair(agent,pair)).rejects.toThrow();
  await expect(chooseReleasePair(ctx,{...pair,base:foreign})).rejects.toThrow();
  await expect(chooseReleasePair(ctx,{...pair,target:partial})).rejects.toThrow();
  await chooseReleasePair(ctx,pair);
  const risks=()=>draftApiRisks(ctx,r.id,r.revision);
  expect(await risks()).toMatchObject([{base,target,breaking:1,articles:1}]);
  const third=await saveCatalog(ctx,{...input,source:source('3')});
  await chooseReleasePair(ctx,{...pair,target:third});
  expect(await risks()).toMatchObject([{base,target:third}]);
  await expect(chooseReleasePair(ctx,{...pair,active:false})).rejects.toThrow();
  await chooseReleasePair(ctx,pair);
  const db=await pools.root.connect();
  try {
    await db.query('begin');
    await db.query('set local session_replication_role = replica');
    await db.query("update hdk_published set title=title || ' 2' where version_id=$1",[item.version]);
    await db.query('commit');
  } finally {
    await db.query('rollback');
    db.release();
  }
  expect((await read()).rows[0]?.articles).toMatchObject([{origin:'both',valid:false}]);
  expect((await read()).rows[0]?.missing).toContain(item.locale);
  await chooseReleasePair(ctx,{...pair,active:false});
  expect(await risks()).toHaveLength(0);
  await chooseReleasePair(ctx,pair);
  await pools.root.query('update hdk_releases set revision=revision+1 where release_id=$1',[r.id]);
  await expect(chooseReleasePair(ctx,pair)).rejects.toThrow();
  expect(await risks()).toHaveLength(0);
  expect(await draftApiRisks(ctx,r.id,r.revision+1)).toHaveLength(0);
});
