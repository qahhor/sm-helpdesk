import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { expect, test } from 'vitest';
import { edgeCacheOverride, staticHeaderRules } from '@/security/csp';

// Веха K3, задача Г4 (ТЗ 18.10 "Кеш", K-T4; решение 0233): заголовки кеша по адресу. Next.js применяет правила
// next.config.ts по порядку, значение того же заголовка из правила ниже заменяет верхнее.

type Condition = { type: 'header' | 'query'; key: string };
type Request = { query?: Record<string, string>; headers?: Record<string, string> };
const rules = staticHeaderRules(['ru', 'uz', 'en']).map((rule) => ({ ...rule, match: getPathMatch(rule.source, { strict: true, removeUnnamedParams: true }) }));
/** Условие has или missing правила Next.js: заголовок (имя без учёта регистра) или параметр строки запроса есть. */
const present = (condition: Condition, request: Request) =>
  condition.type === 'header' ? Object.keys(request.headers ?? {}).some((name) => name.toLowerCase() === condition.key.toLowerCase()) : condition.key in (request.query ?? {});
const applies = (rule: (typeof rules)[number], path: string, request: Request) => {
  const { has = [], missing = [] } = rule as { has?: Condition[]; missing?: Condition[] };
  return rule.match(path) !== false && has.every((c) => present(c, request)) && !missing.some((c) => present(c, request));
};
const last = (path: string, key: string, request: Request = {}) =>
  rules
    .filter((rule) => applies(rule, path, request))
    .flatMap((rule) => rule.headers)
    .filter((header) => header.key === key)
    .at(-1)?.value;

const EDGE = 'Cloudflare-CDN-Cache-Control';

test('Cloudflare caches the public release list and dotted versions at their canonical URLs', () => {
  for (const path of ['/ru/releases', '/en/releases/12.123', '/uz/releases/12.123.4567']) {
    expect(last(path, EDGE), path).toBe('max-age=300');
    expect(last(path, EDGE, { query: { _rsc: 'data' } }), path).toBe('no-store');
    expect(last(path, EDGE, { headers: { RSC: '1' } }), path).toBe('no-store');
    expect(edgeCacheOverride(path, '?utm_source=link', new Headers())).toBe('no-store');
  }
  for (const path of ['/ru/releases/feed.xml', '/ru/releases/12x123', '/ru/releases/1.2/extra', '/ru/help/releases/1.2', '/en/embed/whats-new', '/uz/agent/releases', '/de/releases/1.0']) {
    expect(last(path, EDGE), path).toBeUndefined();
  }
  expect(last('/en/releases/feed.xml', EDGE, { query: { _rsc: 'data' } })).toBe('no-store');
});

test('api answers private, no-store', () => {
  for (const path of ['/api/me', '/api/kb/search', '/api/kb/feedback', '/api/health', '/api/embed/session', '/api/mcp', '/api/kb/answer', '/api/kb/search/click', '/api/kb/view'])
    expect(last(path, 'Cache-Control'), path).toBe('private, no-store');
  // Проверки готовности ставят Cache-Control сами (no-store, этап 1): правило конфигурации его не перетирает
  // (решение 0239, Часть 4). Что ответ всё равно no-store, проверяют ready-worker.spec.ts и kb-cache.spec.ts.
  for (const path of ['/api/ready', '/api/ready/worker']) expect(last(path, 'Cache-Control'), path).toBeUndefined();
  expect(last('/api/readyz', 'Cache-Control')).toBe('private, no-store');
  // Загрузчик виджета остаётся в кеше 5 минут (план M6, решение 9): данных клиентов в нём нет.
  expect(last('/widget/v1/hub-widget.js', 'Cache-Control')).toBe('public, max-age=300');
});

test('only the public help is allowed into the Cloudflare cache, for 5 minutes, search excluded', () => {
  for (const path of ['/ru/kb', '/uz/kb', '/en/kb/', '/ru/kb/a/12-ostatki', '/ru/kb/a/12-ostatki/print', '/ru/kb/s/3-sklad', '/ru/kb/old/page', '/ru/kb/searching-tips'])
    expect(last(path, EDGE), path).toBe('max-age=300');
  // Поиск открытой справки (K4) в открытой зоне, но ответ зависит от запроса: вне кеша (18.10, п. 7).
  for (const path of ['/ru/kb/search', '/uz/kb/search/', '/en/kb/search/more'])
    expect(last(path, EDGE), path).toBeUndefined();
  // Всё остальное: кабинет, рабочее место, вход, политика, API, чужой язык, адрес без языка.
  for (const path of ['/ru/help', '/ru/help/a/12-ostatki', '/ru/agent/kb', '/ru/login', '/ru/legal/privacy', '/api/kb/search', '/api/me', '/de/kb', '/kb', '/ru/kbx', '/ru/tickets', '/', '/ru'])
    expect(last(path, EDGE), path).toBeUndefined();
});

test('router data requests and article files never get the edge cache: purge by page address does not reach them', () => {
  // Проход исправлений K3 и K4, находка B-I1 (решение 0239). Сброс кеша идёт адресом страницы и печати. Запрос данных
  // маршрутизатора (?_rsc=..., заголовки RSC и Next-Router-*) лежит в кеше под другим ключом, файл статьи тоже: после
  // снятия статьи их сброс не снимает.
  const pages = ['/ru/kb', '/ru/kb/a/12-ostatki', '/ru/kb/a/12-ostatki/print', '/uz/kb/s/3-sklad'];
  const data: Request[] = [
    { query: { _rsc: 'abc' } },
    { headers: { RSC: '1' } },
    { headers: { 'Next-Router-Prefetch': '1' } },
    { headers: { 'Next-Router-State-Tree': '%5B%22%22%5D' } },
    { headers: { 'Next-Router-Segment-Prefetch': '/_tree' } },
  ];
  for (const path of pages)
    for (const request of data) expect(last(path, EDGE, request), `${path} ${JSON.stringify(request)}`).toBe('no-store');
  for (const path of ['/ru/kb/a/12-ostatki/files/019ab8c0-0000-7000-8000-000000000001', '/en/kb/a/12-ostatki/files/x']) expect(last(path, EDGE), path).toBe('no-store');
  // Лента: заголовок ставит сам обработчик и только адресу без строки запроса (route.ts ленты).
  expect(last('/ru/kb/feed.xml', EDGE)).toBeUndefined();
});
