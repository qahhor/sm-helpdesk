import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { APP_COLORS, staffAppManifest } from '@/ui/brand/app-manifest';

// Рабочее место как приложение (план CMP1-2, решение 0351): сервис-воркер кеширует только файлы сборки и бренда,
// манифест внутри /{язык}/agent/, цвета из токенов.

type Rule = (request: { method: string; url: string; headers: Map<string, string> }, origin: string) => boolean;

function swRule(): Rule {
  const self: Record<string, unknown> = { addEventListener: () => undefined };
  runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, URL, caches: undefined, fetch: undefined });
  return self.hubCacheable as Rule;
}

const ORIGIN = 'https://hub.smartup24.com';
const req = (path: string, method = 'GET', headers: Record<string, string> = {}) => ({ method, url: `${path.startsWith('http') ? '' : ORIGIN}${path}`, headers: new Map(Object.entries(headers)) });

test('сервис-воркер: в кеш только файлы сборки и бренда', () => {
  const cacheable = swRule();
  expect(cacheable(req('/_next/static/chunks/app-1a2b3c.js'), ORIGIN)).toBe(true);
  expect(cacheable(req('/_next/static/media/montserrat.woff2'), ORIGIN)).toBe(true);
  expect(cacheable(req('/brand/app-icons/app-icon-192.png'), ORIGIN)).toBe(true);
  for (const path of [
    '/ru/agent/queues?queue=mine',
    '/ru/agent/tickets/SUP-1042',
    '/api/agent/unread',
    '/api/files/123/download',
    '/_next/image?url=%2Fx.png&w=64&q=75',
    '/ru/agent/app.webmanifest',
    '/widget/v1/site-widget.js',
    '/sw.js',
    '/ru/tickets/SUP-1042',
  ])
    expect(cacheable(req(path), ORIGIN), path).toBe(false);
  // Действия сервера и запросы RSC не кешируются, даже с адресом из белого списка.
  expect(cacheable(req('/_next/static/chunks/a.js', 'POST'), ORIGIN)).toBe(false);
  expect(cacheable(req('/_next/static/chunks/a.js', 'GET', { 'next-action': 'x' }), ORIGIN)).toBe(false);
  expect(cacheable(req('/_next/static/chunks/a.js', 'GET', { rsc: '1' }), ORIGIN)).toBe(false);
  // Чужой адрес не кешируется.
  expect(cacheable(req('https://cdn.example.com/_next/static/a.js'), ORIGIN)).toBe(false);
});

test('манифест: область и старт внутри рабочего места на своём языке, значки из пакета бренда', () => {
  for (const locale of ['ru', 'uz', 'en'] as const) {
    const manifest = staffAppManifest(locale, 'Smartup Hub');
    expect(manifest.scope).toBe(`/${locale}/agent`);
    expect(manifest.start_url).toBe(`/${locale}/agent/queues?queue=mine`);
    expect(manifest.start_url.startsWith(manifest.scope)).toBe(true);
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(['192x192', '192x192', '512x512', '512x512']);
    const files = readdirSync('public/brand/app-icons');
    for (const icon of manifest.icons) expect(files).toContain(icon.src.replace('/brand/app-icons/', ''));
  }
});

test('цвета манифеста равны токенам слоя 1', () => {
  const tokens = readFileSync('src/ui/tokens.css', 'utf8');
  const value = (name: string) => new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6});`).exec(tokens)?.[1];
  expect(APP_COLORS.theme).toBe(value('sm-header'));
  expect(APP_COLORS.background).toBe(value('sm-bg'));
});
