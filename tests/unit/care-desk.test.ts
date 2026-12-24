import { expect, test } from 'vitest';
import { careDesk, caseHref, ownerNames, queueReturn, taskKey } from '@/app/[locale]/(agent)/agent/client-care/desk';

test('Переход в дело сохраняет выбранную очередь, служебные параметры не переносятся', () => {
  const desk = careDesk({ q: '  Навруз   ', mine: '1', risk: '1', status: 'review', saved: '1', open: '1', ownerId: 'other' });
  expect(desk.filters).toEqual({ q: 'Навруз', mine: true, risk: true, overdue: false, status: 'review' });
  const path = caseHref('case', desk.list);
  expect(queueReturn(new URL(path, 'http://localhost').searchParams.get('list'))).toBe('/agent/client-care?' + desk.list);
  expect(queueReturn('https://example.com')).toBe('/agent/client-care');
  expect(caseHref('case', '')).toBe('/agent/client-care/case');
});

test('Архив сохраняет курсор и убирает признаки открытых дел', () => {
  const { filters } = careDesk({ status: 'closed', before: 'cursor', mine: '1', risk: '1', overdue: '1' });
  expect(filters).toEqual({ status: 'closed', before: 'cursor', mine: true, risk: false, overdue: false });
  expect(careDesk({ before: 'cursor', ownerId: 'free' }).filters).not.toHaveProperty('before');
});

test('Задача зависит от этапа и назначения, закрытое дело не требует назначения', () => {
  expect(taskKey('contact', null)).toBe('assign');
  expect(taskKey('contact', 'a')).toBe('callTask');
  expect(taskKey('review', 'a')).toBe('checkTask');
  expect(taskKey('working', 'a')).toBe('workTask');
  expect(taskKey('closed', null)).toBe('closed');
});

test('Тёзки различимы в фильтре и при назначении', () => {
  const names = ownerNames([{ name: 'Алия', userId: 'a001234' }, { name: 'Алия', userId: 'a009999' }, { name: 'Тимур', userId: 'b' }]);
  expect(names.get('a001234')).not.toBe(names.get('a009999'));
  expect(names.get('b')).toBe('Тимур');
});
