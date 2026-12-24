import {expect, test} from 'vitest';
import {digestFilters, digestHref, digestQuery, reviewRate} from '@/app/[locale]/(agent)/agent/digests/filters';

const after = '412fa420-925f-4317-a523-2aff6042db7c';
test('Сводки. Переключатель сбрасывает страницу, карточка и возврат сохраняют отбор',()=>{
  const filters = digestFilters({find:'  Склад &  сбыт ',kind:'morning',days:'7',status:'unverified',after});
  expect(digestHref(filters)).toBe('/agent/digests?'+new URLSearchParams({find:'Склад & сбыт',kind:'morning',days:'7',status:'unverified',after}));
  expect(digestHref({...filters,status:'reviewed',after:undefined})).not.toContain('after');
  expect(digestQuery(filters).get('find')).toBe('Склад & сбыт');
  expect(digestHref(digestFilters({status:'bogus',kind:'morning&status=bad',days:'365',after:'-'.repeat(36)}))).toBe('/agent/digests');
});
test('Для пустой выборки доли нет, для остальных учитываются обе пометки',()=>{
  expect(reviewRate({unverified:0,reviewed:0})).toBeNull();
  expect(reviewRate({unverified:5,reviewed:0})).toBe(0);
  expect(reviewRate({unverified:3,reviewed:5})).toBe(62.5);
});
