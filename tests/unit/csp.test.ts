import { expect, test } from 'vitest';
import { buildCsp, createNonce, siteSearchOrigins, storageOriginOf } from '@/security/csp';

test('точные адреса сайтов: пустая настройка, безопасные адреса и пробный localhost', () => {
  expect(siteSearchOrigins(undefined)).toEqual([]);
  expect(siteSearchOrigins('https://smartup24.com, https://www.smartup24.com,https://smartup24.com')).toEqual(['https://smartup24.com', 'https://www.smartup24.com']);
  expect(siteSearchOrigins('http://127.0.0.1:3195', true)).toEqual(['http://127.0.0.1:3195']);
  for (const value of ['https://*.example.com', 'http://127.0.0.1:3195', 'http://example.com', 'https://example.com/path', 'https://smartup24.com, *', 'https://user@example.com'])
    expect(() => siteSearchOrigins(value)).toThrow();
});

test('политика из раздела 14.4 ТЗ', () => {
  const csp = buildCsp({ nonce: 'abc', dev: false });
  for (const part of [
    "default-src 'self'",
    "script-src 'self' 'nonce-abc' https://challenges.cloudflare.com",
    "style-src 'self' 'nonce-abc'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    'frame-src https://challenges.cloudflare.com',
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ])
    expect(csp).toContain(part);
  expect(csp).not.toContain('unsafe-inline');
  expect(csp).not.toContain('unsafe-eval');
  // Нарушения в режиме отчётов приходят порталу (проверка main, S9).
  expect(csp).toContain('report-uri /api/csp-report');
});

test('в разработке разрешён eval, которого требует React', () => {
  expect(buildCsp({ nonce: 'abc', dev: true })).toContain("script-src 'self' 'nonce-abc' 'unsafe-eval'");
});

test('хранилище файлов добавляется в img-src, media-src и connect-src', () => {
  const csp = buildCsp({ nonce: 'abc', dev: false, storageOrigin: 'https://files.example.test' });
  expect(csp).toContain("img-src 'self' data: blob: https://files.example.test");
  // Плеер голосового сообщения (VC1-1, решение 0441): файл по ссылке хранилища на 60 секунд.
  expect(csp).toContain("media-src 'self' blob: https://files.example.test");
  expect(csp).toContain("connect-src 'self' https://files.example.test");
});

test('страницы виджета: список адресов вместо запрета', () => {
  const csp = buildCsp({ nonce: 'abc', dev: false, frameAncestors: ['https://smartup.example.test'] });
  expect(csp).toContain('frame-ancestors https://smartup.example.test');
  expect(csp).not.toContain("frame-ancestors 'none'");
});

test('значения с пробелом, кавычкой или точкой с запятой отклоняются', () => {
  expect(() => buildCsp({ nonce: 'a b', dev: false })).toThrow();
  expect(() => buildCsp({ nonce: "a'b", dev: false })).toThrow();
  expect(() => buildCsp({ nonce: '', dev: false })).toThrow();
  expect(() => buildCsp({ nonce: 'abc', dev: false, frameAncestors: ['https://x.test; script-src *'] })).toThrow();
  expect(() => buildCsp({ nonce: 'abc', dev: false, storageOrigin: 'https://x.test/path' })).toThrow();
  expect(() => buildCsp({ nonce: 'abc', dev: false, storageOrigin: 'http://x.test' })).toThrow();
  expect(() => buildCsp({ nonce: 'abc', dev: false, frameAncestors: ['*'] })).toThrow();
});

test('одноразовый код: 16 случайных байт, каждый раз новый', () => {
  const a = createNonce();
  const b = createNonce();
  expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  expect(a).not.toBe(b);
  expect(() => buildCsp({ nonce: a, dev: false })).not.toThrow();
});

test('запрет встраивания действует уже сейчас, а не только в отчётах (ревью M9)', async () => {
  const { STATIC_SECURITY_HEADERS } = await import('@/security/csp');
  const enforced = STATIC_SECURITY_HEADERS.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
  for (const part of ["frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'"]) expect(enforced).toContain(part);
});

test('адрес хранилища для политики берётся из R2_ENDPOINT только при FILE_STORAGE=r2 (решение 0027)', () => {
  expect(storageOriginOf({ FILE_STORAGE: 'r2', R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com' })).toBe('https://acct.r2.cloudflarestorage.com');
  expect(storageOriginOf({ FILE_STORAGE: 'local', R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com' })).toBeUndefined();
  expect(storageOriginOf({})).toBeUndefined();
  const csp = buildCsp({ nonce: 'abc', dev: false, storageOrigin: storageOriginOf({ FILE_STORAGE: 'r2', R2_ENDPOINT: 'https://acct.r2.cloudflarestorage.com' }) });
  expect(csp).toContain('connect-src \'self\' https://acct.r2.cloudflarestorage.com');
  expect(csp).toContain("img-src 'self' data: blob: https://acct.r2.cloudflarestorage.com");
});

test('политика действует, а не только пишет отчёты (аудит 23.11.2026, находка S2)', async () => {
  const { CSP_HEADER } = await import('@/security/csp');
  expect(CSP_HEADER).toBe('Content-Security-Policy');
});

// --- Страницы виджета (план M6, задача 3) ---

test('frame-ancestors с http допускается только для localhost и 127.0.0.1 и только у локального портала', () => {
  const local = buildCsp({ nonce: 'abc', dev: false, frameAncestors: ['http://127.0.0.1:3192', 'https://a.example'], allowLoopbackAncestors: true });
  expect(local).toContain('frame-ancestors http://127.0.0.1:3192 https://a.example');
  expect(() => buildCsp({ nonce: 'abc', dev: false, frameAncestors: ['http://127.0.0.1:3192'] })).toThrow();
  expect(() => buildCsp({ nonce: 'abc', dev: false, frameAncestors: ['http://evil.example'], allowLoopbackAncestors: true })).toThrow();
  expect(() => buildCsp({ nonce: 'abc', dev: false, frameAncestors: ['http://127.0.0.1:3192/path'], allowLoopbackAncestors: true })).toThrow();
});

test('статический запрет встраивания не ставится только на страницы виджета /{язык}/embed', async () => {
  const { staticHeaderRules } = await import('@/security/csp');
  const { getPathMatch } = await import('next/dist/shared/lib/router/utils/path-match');
  const rules = staticHeaderRules(['ru', 'uz', 'en']).map((rule) => ({ ...rule, match: getPathMatch(rule.source, { strict: true, removeUnnamedParams: true }) }));
  const cspOf = (path: string) =>
    rules
      .filter((rule) => rule.match(path) !== false)
      .flatMap((rule) => rule.headers)
      .filter((header) => header.key === 'Content-Security-Policy')
      .map((header) => header.value);
  for (const path of ['/ru/embed', '/ru/embed/report', '/uz/embed/tickets/SUP-12', '/embed/report']) {
    expect(cspOf(path), path).toEqual(["base-uri 'none'; object-src 'none'"]);
  }
  for (const path of ['/', '/ru', '/ru/tickets', '/ru/m/report', '/api/embed/session', '/api/health', '/ru/embedded', '/ru/agent/embed', '/brand/tez/tez-icon.svg', '/de/embed/report']) {
    expect(cspOf(path), path).toEqual(["frame-ancestors 'none'; base-uri 'none'; object-src 'none'"]);
  }
  // Адрес с расширением файла прокси не обрабатывает (src/proxy.ts, matcher): frame-ancestors ему никто не поставит,
  // поэтому статический запрет остаётся (проверка M6, M4).
  for (const path of ['/ru/embed/report.js', '/ru/embed/x.png', '/embed/a.css', '/uz/embed/tickets/logo.svg', '/ru/embed.json', '/ru/m/report.js', '/en/m/icon.png']) {
    expect(cspOf(path), path).toEqual(["frame-ancestors 'none'; base-uri 'none'; object-src 'none'"]);
  }
  // Остальные заголовки на всех адресах.
  for (const path of ['/ru/embed/report', '/api/health'])
    expect(rules.filter((rule) => rule.match(path) !== false).flatMap((rule) => rule.headers.map((h) => h.key))).toEqual(
      expect.arrayContaining(['X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy']),
    );
});

test('страницы виджета и мобильного приложения без Referer, загрузчик виджета в кеше 5 минут (план M6, задачи 4 и 7)', async () => {
  const { staticHeaderRules } = await import('@/security/csp');
  const { getPathMatch } = await import('next/dist/shared/lib/router/utils/path-match');
  const rules = staticHeaderRules(['ru', 'uz', 'en']).map((rule) => ({ ...rule, match: getPathMatch(rule.source, { strict: true, removeUnnamedParams: true }) }));
  // Next.js применяет правила по порядку: значение того же заголовка из правила ниже заменяет верхнее.
  const last = (path: string, key: string) =>
    rules
      .filter((rule) => rule.match(path) !== false)
      .flatMap((rule) => rule.headers)
      .filter((header) => header.key === key)
      .at(-1)?.value;
  for (const path of ['/ru/m/report', '/uz/m/report', '/ru/embed/report', '/en/embed/tickets/12'])
    expect(last(path, 'Referrer-Policy'), path).toBe('no-referrer');
  for (const path of ['/ru', '/ru/tickets/new', '/api/embed/session', '/ru/mobile'])
    expect(last(path, 'Referrer-Policy'), path).toBe('strict-origin-when-cross-origin');
  expect(last('/widget/v1/hub-widget.js', 'Cache-Control')).toBe('public, max-age=300');
  // Микрофон только чату сайта (VC1-4, решение 0444).
  for (const path of ['/ru/embed/site-chat', '/uz/embed/site-chat', '/embed/site-chat']) expect(last(path, 'Permissions-Policy'), path).toBe('camera=(), microphone=(self), geolocation=()');
  for (const path of ['/ru/embed/site-search', '/ru/embed/report', '/ru/tickets', '/api/chat/visitor-voice', '/ru/embed/site-chat/x'])
    expect(last(path, 'Permissions-Policy'), path).toBe('camera=(), microphone=(), geolocation=()');
  expect(last('/ru/tickets', 'Cache-Control')).toBeUndefined();
});

// --- Видео в статьях (решение владельца 0220, пункт 3; решение 0209) ---

test('кадр видео: frame-src YouTube без cookie и плеер Vimeo только по флагу страницы статьи', async () => {
  const { VIDEO_FRAME_ORIGINS } = await import('@/modules/hdk/video');
  const { VIDEO_FRAME_SRC } = await import('@/security/csp');
  // Перечень узлов политики и адреса кадра из кода поставщика совпадают.
  expect([...VIDEO_FRAME_SRC]).toEqual([...VIDEO_FRAME_ORIGINS]);
  const article = buildCsp({ nonce: 'abc', dev: false, videoFrames: true });
  expect(article).toContain('frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com;');
  // Только рамки: скрипты, рисунки и запросы к сайтам видео страница не получает.
  for (const directive of ['script-src', 'img-src', 'connect-src', 'default-src'])
    expect(/youtube|vimeo/.test(article.split('; ').find((part) => part.startsWith(directive)) ?? ''), directive).toBe(false);
  for (const csp of [buildCsp({ nonce: 'abc', dev: false }), buildCsp({ nonce: 'abc', dev: false, videoFrames: false })]) {
    expect(csp).toContain('frame-src https://challenges.cloudflare.com;');
    expect(csp).not.toMatch(/youtube|vimeo/);
  }
});

test('страница статьи для кадра видео: решение клиента и решение на рабочем месте с предпросмотром, больше ничего', async () => {
  const { isVideoPagePath } = await import('@/security/csp');
  for (const path of ['/ru/help/a/12-ostatki', '/uz/help/a/12', '/en/help/a/7-x', '/ru/agent/solutions/12', '/ru/agent/solutions/12/preview', '/ru/agent/kb/read/a/12-ostatki'])
    expect(isVideoPagePath(path), path).toBe(true);
  for (const path of [
    '/ru/help/a/12-ostatki/files/019ab8c0-0000-7000-8000-0000000000aa',
    '/ru/help/a',
    '/ru/help',
    '/ru/agent/solutions',
    '/ru/agent/solutions/new',
    '/ru/agent/solutions/12/files/x',
    '/ru/agent/solutions/12/preview/x',
    '/ru/agent/kb',
    '/ru/agent/kb/read',
    '/ru/agent/kb/read/s/12-sklad',
    '/ru/dev/editor',
    '/ru/embed/report',
    '/ru/m/report',
    '/ru/tickets/SUP-1',
    '/ru/legal/privacy',
    '/ru/help/a/12-ostatki/',
    '/de/help/a/12',
    '/ru/help/a/12%2F..%2Fx',
  ])
    expect(isVideoPagePath(path), path).toBe(false);
});

// Веха K3, задача Б1: страница статьи открытой справки тоже пускает кадр видео; главная, раздел, файл и прежний адрес нет.
test('public article page allows video frames, other kb pages do not', async () => {
  const { isVideoPagePath } = await import('@/security/csp');
  for (const path of ['/ru/kb/a/12-ostatki', '/uz/kb/a/12', '/en/kb/a/7-x']) expect(isVideoPagePath(path), path).toBe(true);
  for (const path of ['/ru/kb', '/ru/kb/a', '/ru/kb/s/12-sklad', '/ru/kb/a/12-ostatki/files/019ab8c0-0000-7000-8000-0000000000aa', '/ru/kb/a/12-ostatki/print', '/ru/kb/a/12-ostatki/', '/ru/kb/a/012', '/ru/kb/a/12.md', '/de/kb/a/12', '/ru/kb/a/12%2F..%2Fx', '/ru/kb/old/12'])
    expect(isVideoPagePath(path), path).toBe(false);
});
