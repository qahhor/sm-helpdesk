import { expect, test } from 'vitest';
import { periodLink, reviewSelection, staffSelection, staffGroups } from '@/app/[locale]/(agent)/agent/metrics/dashboard';

test('Обзор. Смена периода сохраняет линию и разрез, без старых дат, страницы и очереди',()=>{
  const selected = reviewSelection('rating','channel');
  const url = periodLink('/agent/metrics','7','sales',true,selected);
  expect(url).toBe('/agent/metrics?period=7&metric=rating&by=channel&line=sales&noProblems=on');
  expect(reviewSelection('unknown','priority')).toEqual({by:'priority'});
  expect(reviewSelection('response','channel&live=waiting')).toEqual({metric:'response'});
  expect(periodLink('/agent/metrics/staff','30','support',false,{})).toBe('/agent/metrics/staff?period=30');
});

test('Сотрудники. Поиск учитывает части имени в любом порядке, регистр, ё и апостроф',()=>{
  expect(staffSelection('Семён Умаров','  умар  СЕМЕ ')).toBe(true);
  expect(staffSelection('O‘tkir Karimov',"o'tk kar")).toBe(true);
  expect(staffSelection('Семён Умаров','Семен Анвар')).toBe(false);
  expect(staffSelection('Алина','  ')).toBe(true);
});

test('В полной таблице остаются все двенадцать полей, включая рабочие дни и повторное открытие',()=>{
  expect(new Set(Object.values(staffGroups).flat()).size).toBe(12);
  expect(staffGroups.quality).toContain('reopened');
  expect(staffGroups.activity).toContain('workdays');
});
