import { expect, test } from 'vitest';
import { baseHostOf, normalizeSiteDomain, shortSitePath, siteBaseUrl, siteRequest } from '@/modules/hdk/site-address';

// План HDK3, Д3-Д5: чистые правила домена базы. Разбор узла, короткие адреса и что на домене открывается.

test('узел базы это любой чужой узел с доменом; портал, localhost и адрес IP остаются порталом', () => {
  const at = (host: string | null) => baseHostOf(host, 'hub.smartup24.com');
  expect(at('docs.smartup24.com')).toBe('docs.smartup24.com');
  expect(at('DOCS.smartup24.com:443')).toBe('docs.smartup24.com');
  for (const host of ['hub.smartup24.com', 'HUB.smartup24.com:443', 'localhost:3000', '127.0.0.1:3000', '10.0.0.5', '[::1]:3000', 'app', '', null, 'a..b', 'evil.com/path', 'x@y.com']) expect(at(host), String(host)).toBeNull();
  expect(baseHostOf('docs.localhost:3000', 'localhost')).toBe('docs.localhost');
});

test('на домене открывается только открытая зона, короткий адрес ведёт на прежнюю страницу', () => {
  const rewrite = (path: string) => siteRequest(path);
  expect(rewrite('/ru')).toEqual({ rewrite: '/ru/kb' });
  expect(rewrite('/uz/a/12-nomi')).toEqual({ rewrite: '/uz/kb/a/12-nomi' });
  expect(rewrite('/en/a/12-name/print')).toEqual({ rewrite: '/en/kb/a/12-name/print' });
  expect(rewrite('/ru/s/3-razdel')).toEqual({ rewrite: '/ru/kb/s/3-razdel' });
  expect(rewrite('/ru/search')).toEqual({ rewrite: '/ru/kb/search' });
  expect(rewrite('/ru/releases/5.1')).toEqual({ rewrite: '/ru/releases/5.1' });
  expect(rewrite('/ru/legal/privacy')).toEqual({ rewrite: '/ru/legal/privacy' });
  // Длинный адрес уводит на короткий: у страницы один адрес.
  expect(rewrite('/ru/kb/a/12-x')).toEqual({ redirect: '/ru/a/12-x' });
  expect(rewrite('/ru/kb')).toEqual({ redirect: '/ru' });
  for (const path of ['/ru/login', '/ru/staff/login', '/ru/agent', '/ru/agent/kb', '/ru/help', '/ru/help/a/1', '/ru/tickets', '/ru/embed/site-chat', '/ru/m', '/ru/dev/editor', '/ru/aa', '/ru/kb/partners', '/ru/a/../agent', '/de', '/api/me']) expect(rewrite(path), path).toBeNull();
});

test('ссылки на домене короткие, вход и кабинет ведут на портал', () => {
  const short = (path: string) => shortSitePath(path, { code: 'docs', portal: 'https://hub.example.com' });
  expect(short('/ru/kb')).toBe('/ru');
  expect(short('/ru/kb/docs')).toBe('/ru');
  expect(short('/ru/kb/a/1-x?y=1#z')).toBe('/ru/a/1-x?y=1#z');
  expect(short('/ru/kb/search?q=a')).toBe('/ru/search?q=a');
  expect(short('/ru/releases')).toBe('/ru/releases');
  expect(short('/ru/kb/feed.xml')).toBe('/ru/kb/feed.xml');
  expect(short('/ru/login?next=%2Fru')).toBe('https://hub.example.com/ru/login?next=%2Fru');
  expect(short('https://example.com/a')).toBe('https://example.com/a');
  expect(short('#top')).toBe('#top');
});

test('домен: только поддомен, не адрес портала, без порта и пути', () => {
  const ok = (value: string) => normalizeSiteDomain(value, 'hub.smartup24.com');
  expect(ok(' HTTPS://Docs.Smartup24.com/ ')).toBe('docs.smartup24.com');
  for (const bad of ['smartup24.com', 'hub.smartup24.com', '10.0.0.1', 'localhost', 'docs', 'docs.smartup24.com:8080', 'docs.smartup24.com/kb', '*.smartup24.com', 'docs_a.smartup24.com', '', 'docs.localhost']) expect(ok(bad), bad).toBeNull();
  expect(normalizeSiteDomain('docs.localhost', 'localhost')).toBe('docs.localhost');
  expect(siteBaseUrl('https://hub.smartup24.com', 'docs.smartup24.com')).toBe('https://docs.smartup24.com');
  expect(siteBaseUrl('http://localhost:3000', 'docs.localhost')).toBe('http://docs.localhost:3000');
});
