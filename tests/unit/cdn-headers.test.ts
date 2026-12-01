import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { expect, test } from 'vitest';
import { staticHeaderRules } from '@/security/csp';

// Веха K3, задача Г4 (ТЗ 18.10 "Кеш", K-T4; решение 0233): заголовки кеша по адресу. Next.js применяет правила
// next.config.ts по порядку, значение того же заголовка из правила ниже заменяет верхнее.

const rules = staticHeaderRules(['ru', 'uz', 'en']).map((rule) => ({ ...rule, match: getPathMatch(rule.source, { strict: true, removeUnnamedParams: true }) }));
const last = (path: string, key: string) =>
  rules
    .filter((rule) => rule.match(path) !== false)
    .flatMap((rule) => rule.headers)
    .filter((header) => header.key === key)
    .at(-1)?.value;

const EDGE = 'Cloudflare-CDN-Cache-Control';

test('api answers private, no-store', () => {
  for (const path of ['/api/me', '/api/kb/search', '/api/kb/feedback', '/api/health', '/api/embed/session', '/api/mcp', '/api/kb/answer', '/api/kb/search/click'])
    expect(last(path, 'Cache-Control'), path).toBe('private, no-store');
  // Загрузчик виджета остаётся в кеше 5 минут (план M6, решение 9): данных клиентов в нём нет.
  expect(last('/widget/v1/hub-widget.js', 'Cache-Control')).toBe('public, max-age=300');
});

test('only the public help is allowed into the Cloudflare cache, for 5 minutes, search excluded', () => {
  for (const path of ['/ru/kb', '/uz/kb', '/en/kb/', '/ru/kb/a/12-ostatki', '/ru/kb/a/12-ostatki/print', '/ru/kb/a/12-ostatki/files/019ab8c0-0000-7000-8000-000000000001', '/ru/kb/s/3-sklad', '/ru/kb/feed.xml', '/ru/kb/old/page', '/ru/kb/searching-tips'])
    expect(last(path, EDGE), path).toBe('max-age=300');
  // Поиск открытой справки (K4) в открытой зоне, но ответ зависит от запроса: вне кеша (18.10, п. 7).
  for (const path of ['/ru/kb/search', '/uz/kb/search/', '/en/kb/search/more'])
    expect(last(path, EDGE), path).toBeUndefined();
  // Всё остальное: кабинет, рабочее место, вход, политика, API, чужой язык, адрес без языка.
  for (const path of ['/ru/help', '/ru/help/a/12-ostatki', '/ru/agent/kb', '/ru/login', '/ru/legal/privacy', '/api/kb/search', '/api/me', '/de/kb', '/kb', '/ru/kbx', '/ru/tickets', '/', '/ru'])
    expect(last(path, EDGE), path).toBeUndefined();
});
