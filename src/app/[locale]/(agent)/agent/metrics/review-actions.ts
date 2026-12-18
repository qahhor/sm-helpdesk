'use server';

import { refresh } from 'next/cache';
import { chooseReleasePair } from '@/modules/hdk/api/api-comparison';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { requireStaffActor } from '@/modules/hdu/api';
import { isHdtError } from '@/modules/hdt/api';
import { decideRepeat } from '@/modules/hdt/api/repeats';
import { isHdkError } from '@/modules/hdk/api/content-review';
import { reviewMaterial, saveScope, saveCatalog, recheckApi, reviewOperation } from '@/modules/hdk/api/review-policy';
import { classifyRelease, resolveReleaseCheck } from '@/modules/hdk/api/release-evidence';
import { saveInventoryReview } from '@/modules/hdk/api/inventory-review';
import { inventorySources } from './inventory-sources';

export async function save(form: FormData) {
  const staff = await requireStaffActor();
  try {
    await decideRepeat(staff, { ticket: form.get('ticket'), next: form.get('next'), verdict: form.get('verdict') });
    refresh();
    return true;
  } catch (error) {
    if (isHdtError(error)) return false;
    throw error;
  }
}

export async function submit(data:FormData){
  const ctx=await requireStaffActor();
  const field=(name:string)=>data.get(name);
  const id=field('id');
  let savedCatalog:string|undefined;
  try {
    switch(field('task')) {
      case 'pair':
        await chooseReleasePair(ctx,{release:id,revision:field('revision'),base:field('base'),target:field('target'),active:field('active')==='true'});
        break;
      case 'inventory':
        await saveInventoryReview(ctx,inventorySources,{
          kind:field('kind'),id,previous:field('previous')||null,
          fingerprint:field('fingerprint'),checks:data.getAll('checks'),
        });
        break;
      case 'scope': {
        const processes:unknown[]=[];
        for(const value of data.getAll('processes')){
          if(typeof value!=='string')return false;
          try{ processes.push(JSON.parse(value)); }catch{return false;}
        }
        const title=String(field('process')??'').trim();
        if(title)processes.push({moduleId:field('moduleId')||null,type:field('type'),title});
        await saveScope(ctx,{space:id,languages:data.getAll('languages'),processes});
        break;
      }
      case 'article': await reviewMaterial(ctx,{version:id,reference:field('reference'),fingerprint:field('fingerprint'),checks:data.getAll('checks')}); break;
      case 'catalog': {
        const file=field('file');
        if(!(file instanceof File)||!file.size||file.size>900000||!field('confirmed'))return false;
        savedCatalog=await saveCatalog(ctx,{space:field('space'),service:field('service'),expected:field('expected'),audience:field('audience'),source:await file.text()});
        break;
      }
      case 'operation': await reviewOperation(ctx,{id,operation:field('operation'),locale:field('locale'),number:field('number'),
        section:field('section'),checks:data.getAll('checks')});break;
      case 'classify': await classifyRelease(ctx,{id,revision:field('revision'),item:field('item'),reason:field('reason')});break;
      case 'finish': await resolveReleaseCheck(ctx,{id,version:field('version')||null,unaffected:field('outcome')!=='done',reason:field('outcome')});break;
      default: return false;
    }
  } catch(error){
    if(isHdkError(error))return false;
    throw error;
  }
  if (savedCatalog) {
    const lang=field('locale');
    const params=new URLSearchParams({tab:'review',catalog:savedCatalog,lang:lang==='en'||lang==='uz'?lang:'ru'});
    redirect(`/${await getLocale()}/agent/metrics/api?${params}`);
  }
  refresh();
  return true;
}

export async function verifyExamples(data:FormData) {
  const ctx=await requireStaffActor();
  const source=data.get('source');
  if (!(source instanceof File) || !source.size || source.size>900000) return 'badFile' as const;
  try {
    return await recheckApi(ctx,{id:data.get('id'),locale:data.get('locale'),source:await source.text()});
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return error.code==='conflict'?'mismatch' as const:'badFile' as const;
  }
}
