import { expect, test } from 'vitest';
import { readiness, checkTotals } from '@/modules/hdk/release-quality';
import { impactDelta } from '@/modules/hdt/release-trend';

const item={reason:'required',ready:true,translated:['ru','uz']} as const;

test('MET1. Язык требует заголовка и всех пунктов. Неопределённый состав не даёт положительного вывода',()=>{
  expect(readiness(['ru'],['ru'],[]).state).toBe('empty');
  const report=readiness(['ru','uz','en'],['ru','en'],[item,{...item,reason:'pending'}]);
  expect(report.languages.map(l=>[l.locale,l.ready,l.missing])).toEqual([['ru',true,0],['uz',false,0],['en',false,2]]);
  expect(report).toMatchObject({state:'attention',classified:1,pending:1,required:1,verified:1});
  expect(readiness(['ru'],['ru'],[{...item,reason:'noSteps',ready:false}])).toMatchObject({state:'ready',required:0});
  expect(readiness(['ru'],['ru'],[{...item,ready:false}]).state).toBe('attention');
});

test('MET1. Просроченные открытые остаются в базе, неприменимые исключены, раннее закрытие ждёт срока',()=>{
  const ok={done:true,late:false,dueNow:true,verdict:'unchanged'};
  const rows=[ok,{...ok,late:true,verdict:'updated'},{...ok,late:true,done:false,verdict:'pending'},
    {...ok,done:false,verdict:'unaffected'},{...ok,dueNow:false}];
  expect(checkTotals(rows)).toEqual({applicable:4,done:3,due:3,timely:1,overdue:1,late:1,future:1,excluded:1});
});

test('MET1. Разность долей до округления. Пустой знаменатель, неполное окно и нулевая база',()=>{
  const before={total:3,affected:1,complete:true};
  expect(impactDelta(before,{...before,complete:false})).toBeNull();
  expect(impactDelta({...before,total:0,affected:0},before)).toEqual({count:1,points:null});
  expect(impactDelta(before,{...before,affected:2})!.points).toBeCloseTo(100/3);
  expect(impactDelta({...before,affected:0},before)).toMatchObject({count:1});
});
