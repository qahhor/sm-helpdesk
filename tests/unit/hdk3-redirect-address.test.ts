import { expect, test } from 'vitest';
import { helpPath, oldHelpPath, redirectTarget } from '@/modules/hdk/redirect-address';

const HOSTS = ['hub.smartup24.com'];

test('адрес из браузера, с языком и без него даёт один путь', () => {
  for (const value of ['https://hub.smartup24.com/ru/kb/old/page', '/uz/kb/old/page/', '/kb/old/page', ' /KB/Old/Page ']) expect(helpPath(value, HOSTS), value).toBe('/kb/old/page');
  expect(helpPath('/ru/kb', HOSTS)).toBe('/kb');
});

test('чужой узел, выход из справки, строка запроса и подмена схемы не принимаются', () => {
  for (const value of ['https://evil.example/ru/kb/old', '//evil.example/kb', '/ru/agent/kb', '/kb/../agent', '/kb/%2e%2e/x', '/kb/a b', '/kb//x', 'javascript:alert(1)', 'https://hub.smartup24.com@evil.example/kb/x', 'https://hub.smartup24.com/kb/x?next=1', '', `/kb/${'a'.repeat(300)}`])
    expect(helpPath(value, HOSTS), value).toBeNull();
});

test('прежним адресом не бывает адрес, который портал ведёт сам', () => {
  for (const value of ['/kb', '/kb/a/12-zakaz', '/kb/s/3', '/kb/a', '/kb/search', '/kb/feed.xml']) expect(oldHelpPath(value, HOSTS), value).toBeNull();
  expect(oldHelpPath('/kb/articles', HOSTS)).toBe('/kb/articles');
});

test('цель: номер статьи, её адрес или другой путь справки', () => {
  expect(redirectTarget('№125', HOSTS)).toEqual({ article: 125 });
  expect(redirectTarget('https://hub.smartup24.com/ru/kb/a/125-zakaz', HOSTS)).toEqual({ article: 125 });
  expect(redirectTarget('/ru/kb/s/12-sklad', HOSTS)).toEqual({ path: '/kb/s/12-sklad' });
  expect(redirectTarget('https://evil.example', HOSTS)).toBeNull();
});
