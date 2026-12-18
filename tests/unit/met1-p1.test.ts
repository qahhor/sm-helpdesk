import { expect, test } from 'vitest';
import { parseEvaluation } from '@/lib/metrics-evaluation';

test('проверочный прогон не переносит тексты и не принимает счётчики больше базы', () => {
  const parsed = parseEvaluation({locales:[{locale:'uz',total:3,hits:2}],falseShow:{total:5,shown:1},misses:['hidden']});
  expect(parsed?.rows[0]).toEqual({name:'benchSearch',locale:'uz',n:2,total:3});
  expect(JSON.stringify(parsed)).not.toContain('hidden');
  expect(parseEvaluation({locales:[{locale:'uz',total:3,hits:4}],falseShow:{total:5,shown:1}})).toBeNull();
});
import { catalog, requiredLanguages, conclusion } from '@/modules/hdk/review-policy';

test('MET1. Языки, отсутствие результата и критическая ошибка', () => {
  expect(requiredLanguages('public','ru',[])).toEqual(['ru','uz','en']);
  expect(requiredLanguages('internal','uz',['ru'])).toEqual(['ru','uz']);
  expect(conclusion(['passed','pending'])).toBe('pending');
  expect(conclusion(['critical','pending'])).toBe('critical');
});

test('MET1. Разные методы, изменение общей схемы, неразрешимые ссылки и предел импорта', () => {
  const spec = {openapi:'3.0.1', paths:{'/a':{get:{responses:{200:{description:'OK'}}},post:{responses:{201:{description:'Created'}}}}}};
  expect(catalog(spec,2).complete).toBe(true);
  expect(catalog({...spec,paths:{'/a':{get:{}}}},1).complete).toBe(false);
  const copy={...spec,components:{schemas:{Sku:{type:'string'}}}};
  expect(catalog(copy,2).operations[0]!.hash).not.toBe(catalog(spec,2).operations[0]!.hash);
  expect(catalog(copy,2).operations[0]!.hasBody).toBe(false);
  expect(catalog({...spec,paths:{'/a':{get:{responses:{200:{$ref:'#/missing'}}}}}},1).complete).toBe(false);
  expect(catalog(spec,3).complete).toBe(false);
  expect(catalog({...spec, paths:{'/a': {get:{$ref:'https://example.invalid'}}}},1).complete).toBe(false);
  expect(catalog({...spec, paths:Object.fromEntries(Array.from({length:201},(_,i)=>['/'+i,{get:{}}]))},201).complete).toBe(false);
});
import { repeatTotals, type RepeatOrigin } from '@/modules/hdt/repeats';

test('исход с двумя повторами учитывается один раз, незавершённое окно и неизвестный автор исключены', () => {
  const row = { mature: true, trusted: true, reopened: false, repeats: 0, pending: 0, expired: false } satisfies RepeatOrigin;
  const data = repeatTotals([{ ...row, repeats: 2 }, { ...row, pending: 1 }, { ...row, trusted: false, reopened: true }, { ...row, mature: false }]);
  expect(data).toMatchObject({ mature: 3, eligible: 2, repeated: 1, tickets: 2, awaiting: 1, reopened: 1, fresh: 1 });
  expect(repeatTotals([{ ...row, expired: true }]).available).toBe(false);
});
