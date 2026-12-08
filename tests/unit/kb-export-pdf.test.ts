import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parse } from 'yaml';
import { POST } from '@/app/api/internal/kb-export/print/route';
import { authorizedPrintMedia, makePrintAuthorization, makePrintMediaAuthorization } from '@/modules/hdk/api/export-print-capability';
import { exportPrintHtml } from '@/modules/hdk/api/export-print-view';
import { printMediaResponse } from '@/modules/hdk/api/export-print-media';
import type { TransferExportDocument } from '@/modules/hdk/transfer/model';

const previousKey = process.env.ENCRYPTION_KEY;
const key = Buffer.alloc(32, 7).toString('base64');
const html = '<!DOCTYPE html><p>Экспорт</p>';

function printRequest(body: string, authorization?: string) {
  return new Request('http://web:3000/api/internal/kb-export/print', {
    method: 'POST',
    headers: authorization ? { authorization } : {},
    body,
  });
}

test('serves only the exact signed document without cache or network subresources', async () => {
  process.env.ENCRYPTION_KEY = key;
  try {
    const auth = makePrintAuthorization(Buffer.from(html), key);
    const response = await POST(printRequest(html, auth));
    expect(await response.text()).toBe(html);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect((await POST(printRequest(html + ' changed', auth))).status).toBe(404);
    expect((await POST(printRequest(html))).status).toBe(404);
  } finally {
    if (previousKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = previousKey;
  }
});

test('refuses a previously valid document after expiration', async () => {
  process.env.ENCRYPTION_KEY = key;
  try {
    const expired = makePrintAuthorization(Buffer.from(html), key, Date.now() - 60_000);
    expect((await POST(printRequest(html, expired))).status).toBe(404);
  } finally {
    if (previousKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = previousKey;
  }
});

test('the PDF HTML only contains scoped paths for forty one-mebibyte images', () => {
  const media = Array.from({ length: 40 }, (_, index) => {
    const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
    return { id, key: `files/kb/media/${id}`, mime: 'image/png', size: 1024 * 1024, hash: 'a'.repeat(64) };
  });
  const document: TransferExportDocument = {
    title: 'Images',
    scope: 'article',
    locale: 'en',
    articleLinks: {},
    images: {},
    articles: [{
      title: 'Images', number: 1, locale: 'en', productVersion: null,
      publishedOn: '2026-12-03', summary: '', url: 'https://help.example/en/kb/a/1-images', sections: [],
      doc: { version: 1, blocks: media.map(({ id }) => ({ type: 'image', attrs: { id, fileId: id, alt: '' } })) },
    }],
  };
  const result = exportPrintHtml(document, new Set(media.map(({ id }) => id)));
  expect(result).toContain(`src="/api/internal/kb-export/media/${media[39].id}"`);
  expect(Buffer.byteLength(result)).toBeLessThan(100_000);

  const authorization = makePrintMediaAuthorization(media[0], key);
  expect(authorizedPrintMedia(authorization, media[0].id, key)).toMatchObject(media[0]);
  expect(authorizedPrintMedia(authorization, media[1].id, key)).toBeNull();
  expect(authorizedPrintMedia(authorization, media[0].id, Buffer.alloc(32, 4).toString('base64'))).toBeNull();
});

test('the private media route validates the stored size and digest before returning bytes', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const data = Buffer.from('fixture image');
  const media = { id, key: `files/kb/media/${id}`, mime: 'image/png', size: data.length, hash: createHash('sha256').update(data).digest('hex') };
  const authorization = makePrintMediaAuthorization(media, key);
  const request = new Request(`http://web:3000/api/internal/kb-export/media/${id}`, { headers: { authorization } });
  process.env.ENCRYPTION_KEY = key;
  try {
    const response = await printMediaResponse(request, id, async (path) => path === media.key ? new Response(data).body : null);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/png');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(data);
    expect((await printMediaResponse(request, id, async () => new Response('forged image!').body)).status).toBe(404);
    expect((await printMediaResponse(request, id, async () => new Response('oversized image').body)).status).toBe(404);
    expect((await printMediaResponse(new Request(request.url), id, async () => {
      throw new Error('unsigned content must never read storage');
    })).status).toBe(404);
  } finally {
    if (previousKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = previousKey;
  }
});

test.each(['compose.prod.yaml', 'compose.export.yaml'])('%s isolates the print network and worker socket', (file) => {
  const compose = parse(readFileSync(file, 'utf8'), { merge: true });
  const participants = Object.entries<{ networks?: string[] }>(compose.services)
    .filter(([, service]) => service.networks?.includes('export_print')).map(([name]) => name);
  // Браузер печати видит только шлюз печати, а не портал целиком (K-T14, решение 0253).
  expect(participants.sort()).toEqual(['export', 'export-gate']);
  const gate = compose.services['export-gate'];
  expect(gate.image).toBe(compose.services.caddy?.image ?? gate.image);
  expect(gate.image).toMatch(/^caddy:[0-9.]+@sha256:/);
  expect(gate.read_only).toBe(true);
  expect(gate.cap_drop).toEqual(['ALL']);
  for (const key of ['ports', 'env_file', 'privileged']) expect(gate[key]).toBeUndefined();
  expect(gate.volumes).toContain('./docker/kb-export/Caddyfile.gate:/etc/caddy/Caddyfile:ro');
  expect(compose.networks.export_print.internal).toBe(true);
  expect(compose.networks.export_print.driver_opts['com.docker.network.bridge.gateway_mode_ipv4']).toBe('isolated');
  const renderer = compose.services.export;
  expect(renderer.read_only).toBe(true);
  expect(renderer.user).toBe('1001:1001');
  expect(renderer.cap_drop).toEqual(['ALL']);
  expect(renderer.networks).toEqual(['export_print']);
  expect(renderer.volumes).toEqual(['export_socket:/run/kb-export']);
  expect(compose.services.worker.volumes).toContain('export_socket:/run/kb-export:ro');
  expect(compose.services.web?.volumes ?? []).not.toContain(expect.stringContaining('export_socket'));
  expect(compose.volumes.export_socket.driver_opts.type).toBe('tmpfs');
  for (const key of ['ports', 'secrets', 'env_file', 'environment', 'privileged']) {
    expect(renderer[key]).toBeUndefined();
  }
  expect(renderer.mem_limit).toBeDefined();
  expect(renderer.cpus).toBeDefined();
  expect(renderer.pids_limit).toBeGreaterThan(0);
});

test('prints a localized section with linked contents, current URL QR and article language', () => {
  const article = {
    number: 7,
    title: 'Ўзбекистон <савол>',
    locale: 'uz' as const,
    productVersion: '4.2',
    publishedOn: '2026-12-03',
    summary: 'Савол ва жавоб',
    url: 'https://help.example/uz/kb/a/7-test',
    sections: ['Справка'],
    doc: {
      version: 1 as const,
      blocks: [{
        type: 'paragraph' as const,
        attrs: { id: 'paragraph-1' },
        content: [{ type: 'text' as const, text: 'Portal', marks: [{ type: 'link' as const, attrs: { href: '/uz/help' } }] }],
      }],
    },
  };
  const model: TransferExportDocument = {
    title: 'Справка',
    scope: 'section',
    locale: 'ru',
    articles: [article],
    images: {},
    articleLinks: {},
  };
  const html = exportPrintHtml(model);
  expect(html).toContain('Оглавление');
  expect(html).toContain('href="#article-7"');
  expect(html).toContain('Ўзбекистон &lt;савол&gt;');
  expect(html).toContain('lang="uz"');
  expect(html).toContain('4.2');
  expect(html).toContain(article.url);
  expect(html).toContain('href="https://help.example/uz/help"');
  expect(html).toContain('data:image/svg+xml;base64,');
  expect(html).not.toContain('<button');
  const single = exportPrintHtml({ ...model, scope: 'article' });
  expect(single).toContain('<html lang="uz">');
  expect(single).not.toContain('<nav');
});

test('шлюз печати пропускает только служебные адреса и не передаёт адрес посетителя', () => {
  const gate = readFileSync('docker/kb-export/Caddyfile.gate', 'utf8');
  expect(gate).toMatch(/admin off/);
  expect(gate).toMatch(/:8090/);
  const allowed = [...gate.matchAll(/^\s*path\s+(.+)$/gm)].map((m) => m[1]!.trim());
  expect(allowed.sort()).toEqual(['/api/internal/kb-export/media/*', '/api/internal/kb-export/print']);
  for (const header of ['Cf-Connecting-Ip', 'X-Real-Ip', 'X-Forwarded-For']) expect(gate).toContain(`header_up -${header}`);
  expect(gate).toMatch(/respond 404/);
  const render = readFileSync('docker/kb-export/render.mjs', 'utf8');
  expect(render).not.toContain('web:3000');
  expect(render).toContain('http://export-gate:8090/api/internal/kb-export/print');
});

test('KB-06: every printed page has a header with the title and the export date, the footer keeps the page number', () => {
  const article = {
    number: 3, title: 'Закрытие смены', locale: 'ru' as const, productVersion: null, publishedOn: '2026-12-03', summary: '',
    url: 'https://help.example/ru/kb/a/3-test', sections: [], doc: { version: 1 as const, blocks: [] },
  };
  const model: TransferExportDocument = { title: 'Закрытие смены', scope: 'article', locale: 'ru', articles: [article], images: {}, articleLinks: {} };
  // 08.12.2026, 23:30 по Ташкенту: дата выгрузки по поясу портала.
  const exportedOn = new Date('2026-12-08T18:30:00Z');
  const html = exportPrintHtml(model, new Set(), exportedOn);
  expect(html).toMatch(/@top-center\s*\{\s*content:\s*"Закрытие смены · 08\.12\.2026";/);
  expect(html).toMatch(/@bottom-center\s*\{\s*content:\s*counter\(page\) " \/ " counter\(pages\);/);
  // Выгрузка раздела: в колонтитуле название раздела, дата по языку выгрузки.
  const section = exportPrintHtml({ ...model, scope: 'section', title: 'Касса', locale: 'en' }, new Set(), exportedOn);
  expect(section).toContain('content: "Касса · 8 Dec 2026";');
});

test('KB-06: the header text is escaped for CSS: quotes, backslashes, line breaks and markup do not leave the string', () => {
  const title = 'Смена "A" \\ <b>&</b>\n</style><script>alert(1)</script>';
  const article = {
    number: 4, title, locale: 'ru' as const, productVersion: null, publishedOn: '2026-12-03', summary: '',
    url: 'https://help.example/ru/kb/a/4-test', sections: [], doc: { version: 1 as const, blocks: [] },
  };
  const html = exportPrintHtml({ title, scope: 'article', locale: 'ru', articles: [article], images: {}, articleLinks: {} }, new Set(), new Date('2026-12-08T06:00:00Z'));
  const header = /@top-center\s*\{\s*content:\s*"((?:[^"\\]|\\.)*)";/.exec(html)?.[1] ?? '';
  expect(header).toBe('Смена \\22 A\\22  \\5C  \\3C b\\3E \\26 \\3C /b\\3E \\A \\3C /style\\3E \\3C script\\3E alert(1)\\3C /script\\3E  · 08.12.2026');
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
  expect(style).not.toMatch(/<\/?(style|script|b)\b/i);
  expect(html).not.toContain('<script');
});
