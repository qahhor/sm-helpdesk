import { test, expect } from 'vitest';
import { compareContacts } from '@/modules/hdt/contact-totals';
import { deskParams, recordHref } from '@/app/[locale]/(agent)/agent/contacts/desk';
import { reportPeriods, callBuckets, reportLink } from '@/app/[locale]/(agent)/agent/contacts/report-view';

test('Отчёт. Полночь в Ташкенте, текущий високосный месяц и 7 дней с включённой датой', () => {
  const periods = reportPeriods(new Date('2028-01-31T19:00:00.000Z'));
  expect(periods.calendar).toEqual({from:'2028-02-01',to:'2028-02-29'});
  expect(periods.week).toEqual({from:'2028-01-26',to:'2028-02-01'});
  expect(periods.month.from).toBe('2028-01-03');
});

test('Динамика сохраняет пропуски, учитывает границу дня и последний неполный интервал',()=>{
  const attempts = ['2026-11-30T19:00:00Z','2026-12-07T18:59:59Z','2026-12-15T08:00:00Z','2026-12-15T19:00:00Z'];
  expect(callBuckets('2026-12-01','2026-12-15',attempts.map((at,i)=>({at:new Date(at),reached:i>0})))).toEqual([
    {from:'2026-12-01',to:'2026-12-07',total:2,reached:1},
    {from:'2026-12-08',to:'2026-12-14',total:0,reached:0},
    {from:'2026-12-15',to:'2026-12-15',total:1,reached:1},
  ]);
});

test('Переход в запись сохраняет выборку отчёта без произвольного адреса, смена разреза сбрасывает страницу',()=>{
  const source = deskParams('view=report&ownerId=A&campaignId=B&panel=records&rows=calls&skip=20&id=x&back=external');
  expect(recordHref('taskId','t',source)).not.toContain('external');
  expect(source.toString()).toBe('view=report&ownerId=A&campaignId=B&panel=records&rows=calls&skip=20');
  expect(reportLink(source,{panel:'team',rows:''})).toBe('/agent/contacts?view=report&ownerId=A&campaignId=B&panel=team');
});

test('Сравнение отличает исполнителя, звонившего и оцениваемого. Не присваивает кампании независимый звонок',()=>{
  const date = new Date();
  const tasks = [{campaignId:'campaign',ownerId:'A',initialDueOn:date,finishedOn:date,status:'done'}];
  const calls = [{actorId:'B',verified:true,reached:false,campaignId:'campaign'},{actorId:'B',verified:false,reached:true,campaignId:null}];
  const reviews = [{agentId:'C',status:'disputed',score:90,campaignId:'campaign'},{agentId:'C',status:'published',score:0,campaignId:'campaign'}];
  expect(compareContacts(tasks,calls,reviews,false)).toMatchObject([
    {id:'A',plan:100,reach:null},{id:'B',reach:50,plan:null},{id:'C',quality:0,graded:1},
  ]);
  expect(compareContacts(tasks,calls,reviews,true)).toMatchObject([
    {id:'campaign',plan:100,reach:0,quality:0,calls:1},
  ]);
});
