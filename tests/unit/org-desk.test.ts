import { expect, test } from 'vitest';
import { orgListHref, orgListReturn, readOrgDesk, withOrgList } from '@/app/[locale]/(agent)/agent/organizations/desk';

test('из карточки и с вкладки людей возвращаемся к тому же отбору и странице', () => {
  const desk = readOrgDesk({ q: ['  Опт & К ', 'нет'], state: 'passive', category: 'none', people: 'empty', sort: 'members', page: '2' });
  const href = withOrgList('/agent/organizations/example?tab=people', orgListHref(desk));
  const params = new URL(href, 'https://example.test').searchParams;
  expect(params.get('tab')).toBe('people');
  expect(orgListReturn(params.get('list')!)).toBe('/agent/organizations?q=%D0%9E%D0%BF%D1%82+%26+%D0%9A&state=passive&category=none&people=empty&sort=members&page=2');
});

test('пустой отбор не меняет ссылки, неизвестные значения и чужой адрес не возвращаются', () => {
  const base = '/agent/organizations';
  expect(orgListReturn('https://example.test/other')).toBe(base);
  expect(orgListReturn('state=bad&category=bad&page=999999&server=bad&people=bad&sort=bad')).toBe(base);
  expect(withOrgList('/card', base)).toBe('/card');
  expect(orgListHref(readOrgDesk({ page: '1', q: '  ' }))).toBe(base);
});
