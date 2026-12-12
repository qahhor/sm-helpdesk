import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { registerEmbedOriginsLoader, SITE_WIDGET_PREFIX } from '@/security/embed-frame';

// Рамка страниц для сайтов (поиск справки и чат сайта; план EXT1-3, решение 0342, уточнение 12.12). Ключ чата сайта:
// только адреса этого виджета. Ключ, который не принадлежит действующему чату сайта (ключ сервера Smartup, неизвестный,
// выключенный виджет): как без ключа, общий список SITE_SEARCH_EMBED_ORIGINS. Ключ ничего не добавляет к нему.

vi.mock('next-intl/middleware', () => ({ default: () => (request: NextRequest) => NextResponse.next({ request: { headers: request.headers } }) }));
const { proxy } = await import('@/proxy');

const SERVER = 'a'.repeat(32);
const WIDGET = 'b'.repeat(32);
const SITES = 'https://smartup24.com';

beforeEach(() => {
  process.env.SITE_SEARCH_EMBED_ORIGINS = SITES;
  registerEmbedOriginsLoader(async () => new Map([[SERVER, ['https://erp.client.example']], [`${SITE_WIDGET_PREFIX}${WIDGET}`, ['https://sales.smartup.uz']]]));
});
afterEach(() => {
  delete process.env.SITE_SEARCH_EMBED_ORIGINS;
  registerEmbedOriginsLoader(null);
});

const ancestors = async (path: string) => {
  const response = await proxy(new NextRequest(`http://localhost:3100${path}`));
  return /(?:^|;)\s*frame-ancestors ([^;]+)/.exec(response.headers.get('content-security-policy') ?? '')?.[1];
};

test('ключ чата сайта: только адреса виджета, общий список ему не добавляется', async () => {
  for (const page of ['site-search', 'site-chat']) expect(await ancestors(`/ru/embed/${page}?key=${WIDGET}`), page).toBe('https://sales.smartup.uz');
});

test('без ключа, с ключом сервера Smartup и с неизвестным ключом: общий список сайтов', async () => {
  for (const page of ['site-search', 'site-chat'])
    for (const query of ['', `?key=${SERVER}`, `?key=${'c'.repeat(32)}`, '?key=junk']) expect(await ancestors(`/en/embed/${page}${query}`), `${page}${query}`).toBe(SITES);
});

test('страница виджета Smartup по ключу сервера, ключ чата сайта её не открывает', async () => {
  expect(await ancestors(`/ru/embed/report?key=${SERVER}`)).toBe('https://erp.client.example');
  expect(await ancestors(`/ru/embed/report?key=${WIDGET}`)).toBe("'none'");
});
