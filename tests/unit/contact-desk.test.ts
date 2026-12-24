import { expect, test } from 'vitest';
import { deskParams, deskHref, recordHref, toneFor } from '@/app/[locale]/(agent)/agent/contacts/desk';

test('CC1. Смена фильтра сбрасывает страницу и взаимоисключающие условия', () => {
  const params = deskParams('ownerId=old&page=50&search=SUP-1044&status=done');
  const link = new URL(deskHref(params, { mine:'1', ownerId:'', status:'overdue' }), 'http://localhost');
  expect(Object.fromEntries(link.searchParams)).toEqual({search:'SUP-1044',status:'overdue',mine:'1'});
  expect(params.get('page')).toBe('50');
  expect(deskHref(params,{page:'100'})).toContain('page=100');
});

test('CC1. Возврат из карточки не принимает произвольный маршрут, вложенный переход или команды', () => {
  const params = deskParams('view=wrap&search=A%26B&mine=1&page=50&saved=1&id=fake&back=evil&next=https://example.org');
  const link = new URL(recordHref('id','test',params),'http://localhost');
  expect(link.pathname).toBe('/agent/contacts');
  expect(link.searchParams.get('id')).toBe('test');
  expect(Object.fromEntries(deskParams(link.searchParams.get('back')!))).toEqual({view:'wrap',search:'A&B',mine:'1',page:'50'});
  expect(deskParams('view=invalid&new=1&page=51&mine=0').size).toBe(0);
  expect(Object.fromEntries(deskParams('view=report&new=1&page=51&mine=0&panel=team&back=evil&next=https://example.org')))
    .toEqual({ view: 'report', panel: 'team' });
  expect(deskHref(deskParams('orgId=test&personId=member'),{orgId:''})).toBe('/agent/contacts');
});

test('CC1. Просрочка, проверка, отмена и завершение различимы', () => {
  expect(['overdue','verify','cancelled','done'].map(toneFor)).toEqual(['danger','orange','gray','green']);
  expect(toneFor('refused')).not.toBe('green');
});
