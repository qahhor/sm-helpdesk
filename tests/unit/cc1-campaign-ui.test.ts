import { expect, test } from 'vitest';
import { campaignActions, campaignHref, campaignParams, campaignIssue, summarizeTasks } from '@/app/[locale]/(agent)/agent/contacts/campaigns';

test('Возврат к выборке кампаний сохраняет только разрешённые поля', () => {
  const input = new URLSearchParams('view=campaigns&member=m&source=manual&find=Test+%25&state=paused&focus=x&new=1&back=https://example.com');
  const filters = campaignParams(k=>input.get(k) || undefined,50);
  expect(Object.fromEntries(filters)).toEqual({member:'m',source:'manual',find:'Test %',state:'paused',listPage:'50'});
  expect(campaignHref(filters,{focus:'current'})).toContain('find=Test+%25');
  expect(campaignHref(filters,{state:''})).not.toContain('state=');
  expect(campaignParams(()=>undefined,-50).size).toBe(0);
});

test('Доступность операций отражает статус, настройки и незакрытые задачи', () => {
  expect(campaignActions('draft',false,0,true)).toEqual(['cancel']);
  expect(campaignActions('draft',true,0,false)).toEqual(['cancel']);
  expect(campaignActions('draft',true,0,true)).toEqual(['launch','cancel']);
  expect(campaignActions('active',true,1,true)).toEqual(['pause','cancel']);
  expect(campaignActions('paused',true,0,true)).toEqual(['resume','complete','cancel']);
  expect(campaignActions('paused',true,1,false)).toEqual(['cancel']);
  for(const state of ['completed','cancelled']) expect(campaignActions(state,true,0,true)).toEqual([]);
  expect(summarizeTasks({total:8,open:2,cancelled:3,late:1,waiting:0}).done).toBe(3);
});

test('Срок по Ташкенту, период, рабочие дни и взаимоисключающие источники', () => {
  const now = Date.parse('2030-01-01T09:00Z');
  const form = new FormData();
  const check = () => campaignIssue(form,now);
  for(const [key,value] of Object.entries({due:'2030-01-01T14:00',mode:'manual',from:'09:00',until:'18:00'})) form.set(key,value);
  expect(check()).toBe('dueError');
  form.set('due','2030-01-01T14:01');
  expect(check()).toBe('windowError');
  form.append('days','0');
  expect(check()).toBe('listError');
  form.set('import','one');
  expect(check()).toBeNull();
  form.set('csv',new File(['csv'],'rows.csv'));
  expect(check()).toBe('listError');
  form.delete('import');
  expect(check()).toBeNull();
  form.set('starts','2030-01-01T14:01');
  expect(check()).toBe('periodError');
  form.delete('starts');
  form.set('ends','2030-01-01T14:00');
  expect(check()).toBe('periodError');
  form.delete('ends');
  form.set('from','18:00');
  expect(check()).toBe('windowError');
});
