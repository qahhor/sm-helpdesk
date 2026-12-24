import {test,expect} from 'vitest';
import {reviewHref, moveReview, reviewTotals} from '@/app/[locale]/(agent)/agent/ai-review/desk';
import {readReview} from '@/app/[locale]/(agent)/agent/ai-review/query';

test('Разбор. Фильтры ссылки сохраняются, курсор при переходе в другую группу удаляется',()=>{
  const filters=readReview({list:'flagged',find:' SUP-456 ',reason:'wrong_solution',decision:'answer',scope:'all'});
  const href=reviewHref(filters,{before:'2026-12-14T00:00:00.000000Z,0192807a-3e8a-7000-bb99-23879a542013'});
  const url=new URL(href,'http://localhost');
  const returned=readReview(Object.fromEntries(url.searchParams));
  expect(returned).toMatchObject({...filters,before:expect.any(String)});
  expect(reviewHref(returned,{list:'sample'})).toBe('/agent/ai-review?list=sample&scope=all&find=SUP-456');
  expect(reviewHref(returned,{scope:'reviewed'})).toContain('reason=wrong_solution');
  expect(reviewHref(returned,{scope:'reviewed'})).not.toContain('before=');
  expect(reviewHref(readReview({scope:'other',reason:'unknown',before:'wrong',list:'invalid'}))).toBe('/agent/ai-review');
});

test('Повторная запись итога перемещает только один ответ и не меняет общий объём',()=>{
  const empty={open:0,solution_fixed:0,threshold_raised:0,no_change:0};
  expect(reviewTotals(empty).percent).toBeNull();
  const saved=moveReview({...empty,open:2},null,'no_change');
  expect(reviewTotals(saved)).toMatchObject({open:1,reviewed:1,all:2,percent:50});
  const edited=moveReview(saved,'no_change','solution_fixed');
  expect(edited).toEqual({...empty,open:1,solution_fixed:1});
  expect(moveReview(edited,'solution_fixed','solution_fixed')).toEqual(edited);
});
