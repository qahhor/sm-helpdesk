// Политика CSP портала (ТЗ, раздел 14.4). Встроенные скрипты и стили разрешены только
// с одноразовым кодом запроса (nonce), unsafe-inline нет.

// Относительный путь: файл читает и next.config.ts, где псевдонима @/ нет.
import { LOCALES } from '../i18n/locales';

const TURNSTILE = 'https://challenges.cloudflare.com';
/**
 * Кадр видео в статье (решение владельца 0220, пункт 3; решение 0209): YouTube без cookie и плеер Vimeo. Только
 * frame-src и только на страницах статей (isVideoPagePath); скрипты, рисунки и запросы к этим узлам не разрешаются.
 * Тот же список строит адрес кадра (src/modules/hdk/video.ts, VIDEO_FRAME_ORIGINS; тест сверяет).
 */
export const VIDEO_FRAME_SRC = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com'] as const;
const LOCALE_PART = `(?:${LOCALES.join('|')})`;
/**
 * Страницы статей: статья кабинета /help/a/{номер}-{slug}, статья открытой справки /kb/a/{номер}-{slug} (веха K3,
 * задача Б1), статья базы знаний для чтения сотрудником (план HDK3, Б1), решение на рабочем месте и его предпросмотр.
 */
const VIDEO_PAGE = new RegExp(`^/${LOCALE_PART}/(?:(?:help|kb)/a/[1-9][0-9]{0,11}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?|agent/kb/read/a/[1-9][0-9]{0,11}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?|agent/solutions/[0-9]{1,12}(?:/preview)?)$`);

/** Страница статьи, на которой читатель может открыть кадр видео: только ей политика даёт frame-src сайтов видео. */
export function isVideoPagePath(pathname: string): boolean {
  return VIDEO_PAGE.test(pathname);
}
/** Адрес приёма отчётов о нарушениях: src/app/api/csp-report/route.ts. */
export const CSP_REPORT_PATH = '/api/csp-report';
const NONCE = /^[A-Za-z0-9+/_-]+={0,2}$/;

const LOOPBACK = new Set(['localhost', '127.0.0.1']);

/**
 * Адрес источника для политики: только схема https, узел и порт. allowLoopbackHttp: портал сам работает на localhost,
 * тогда допускается и http для localhost и 127.0.0.1 (демонстрационная страница Smartup Web, решение 0015).
 */
function assertOrigin(value: string, name: string, allowLoopbackHttp = false): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`CSP: ${name} должен быть адресом вида https://узел`);
  }
  const loopbackHttp = allowLoopbackHttp && url.protocol === 'http:' && LOOPBACK.has(url.hostname);
  if ((url.protocol !== 'https:' && !loopbackHttp) || url.origin !== value) throw new Error(`CSP: ${name} должен быть адресом вида https://узел`);
  return value;
}

/** Только точные адреса сайтов, без путей, шаблонов и данных входа. Пустая настройка запрещает встраивание. */
export function siteSearchOrigins(value: string | undefined, allowLoopbackHttp = false): string[] {
  if (!value?.trim()) return [];
  return [...new Set(value.split(',').map((item) => {
    const origin = assertOrigin(item.trim(), 'SITE_SEARCH_EMBED_ORIGINS', allowLoopbackHttp);
    if (origin.includes('*')) throw new Error('CSP: для поиска нужен точный адрес сайта');
    return origin;
  }))];
}

/**
 * Адрес хранилища файлов для политики: браузер кладёт файлы в R2 и показывает картинки оттуда (решение 0027).
 * Локальное хранилище отдаёт файлы с адреса портала, ему отдельный источник не нужен. Значение проверено src/env.ts.
 */
export function storageOriginOf(source: Record<string, string | undefined>): string | undefined {
  return source.FILE_STORAGE === 'r2' && source.R2_ENDPOINT ? source.R2_ENDPOINT : undefined;
}

/** Одноразовый код запроса: 16 случайных байт в base64. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/**
 * Собирает значение заголовка Content-Security-Policy.
 *
 * @param opts.nonce одноразовый код запроса
 * @param opts.dev режим разработки: React использует eval для отладки
 * @param opts.storageOrigin адрес хранилища файлов, появляется вместе с вложениями
 * @param opts.frameAncestors кто может встраивать страницу. Только для страниц виджета /embed: адреса сервера Smartup,
 *   чей ключ встраивания стоит в адресе страницы (решение 6 плана M6). Без параметра встраивание запрещено.
 * @param opts.allowLoopbackAncestors портал работает на localhost: в frameAncestors допускается http для localhost
 *   и 127.0.0.1.
 * @param opts.videoFrames страница статьи (isVideoPagePath): frame-src получает узлы кадра видео (VIDEO_FRAME_SRC).
 */
export function buildCsp(opts: {
  nonce: string;
  dev: boolean;
  storageOrigin?: string;
  frameAncestors?: readonly string[];
  allowLoopbackAncestors?: boolean;
  videoFrames?: boolean;
}): string {
  if (!NONCE.test(opts.nonce)) throw new Error('CSP: недопустимый одноразовый код');
  const nonce = `'nonce-${opts.nonce}'`;
  const storage = opts.storageOrigin ? ` ${assertOrigin(opts.storageOrigin, 'storageOrigin')}` : '';
  const ancestors =
    opts.frameAncestors && opts.frameAncestors.length > 0
      ? opts.frameAncestors.map((origin) => assertOrigin(origin, 'frameAncestors', opts.allowLoopbackAncestors)).join(' ')
      : "'none'";

  return [
    "default-src 'self'",
    `script-src 'self' ${nonce}${opts.dev ? " 'unsafe-eval'" : ''} ${TURNSTILE}`,
    `style-src 'self' ${nonce}`,
    // blob: миниатюры выбранных файлов до отправки (URL.createObjectURL), только из памяти страницы.
    `img-src 'self' data: blob:${storage}`,
    // Плеер голосового сообщения (VC1-1, решение 0441): файл по ссылке хранилища на 60 секунд; blob: прослушивание
    // своей записи в чате сайта до отправки (VC1-4).
    `media-src 'self' blob:${storage}`,
    `connect-src 'self'${storage}`,
    `frame-src ${TURNSTILE}${opts.videoFrames ? ` ${VIDEO_FRAME_SRC.join(' ')}` : ''}`,
    `frame-ancestors ${ancestors}`,
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
    // Нарушения приходят порталу (проверка main, S9). report-to не задан: с ним Chrome перестаёт
    // слать отчёты на report-uri, а Firefox report-to не знает.
    `report-uri ${CSP_REPORT_PATH}`,
  ].join('; ');
}

/**
 * Политика действует (ТЗ 14.4; аудит 23.11.2026, находка S2): нарушение блокируется, отчёт о нём приходит порталу.
 * До волны 0 плана аудита она работала в режиме отчётов; браузерные тесты подтвердили, что страницы её не нарушают.
 */
export const CSP_HEADER = 'Content-Security-Policy';

/** Заголовки, одинаковые для всех ответов, кроме страниц виджета. Их ставит next.config.ts (staticHeaderRules). */
export const STATIC_SECURITY_HEADERS = [
  // Для ответов, которые не идут через прокси (обработчики /api, файлы): портал нельзя встроить
  // в чужую страницу. Для страниц виджета /embed запрет заменяет список адресов сервера Smartup (staticHeaderRules).
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'none'; object-src 'none'" },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
] as const;

/** Разрешения страницы чата сайта: микрофон своему адресу (рамке с allow="microphone" на сайте клиента). */
export const SITE_CHAT_PERMISSIONS = 'camera=(), microphone=(self), geolocation=()';

/** Та же статическая политика для страниц виджета: без frame-ancestors, его ставит прокси по ключу сервера. */
export const EMBED_STATIC_CSP = { key: 'Content-Security-Policy', value: "base-uri 'none'; object-src 'none'" } as const;

/**
 * Правила заголовков для next.config.ts (план M6, задача 3). Браузер применяет каждый заголовок CSP: статический
 * frame-ancestors 'none' на странице виджета запретил бы встраивание при любом списке прокси. Поэтому страницы
 * /{язык}/embed (и адрес без языка, который прокси перенаправляет) получают статическую политику без frame-ancestors,
 * а все остальные адреса, включая /api/embed/* и /{язык}/m/*, сохраняют запрет. X-Frame-Options портал не ставит
 * нигде: он не умеет списка адресов и спорил бы с frame-ancestors.
 */
/** Заголовок срока для Cloudflare: Cloudflare читает его раньше Cache-Control и браузеру не передаёт. */
export const EDGE_CACHE_HEADER = 'Cloudflare-CDN-Cache-Control';
/** Срок открытой справки в кеше Cloudflare (решение 0233). */
export const EDGE_CACHE_PUBLIC = 'max-age=300';
const releaseVersion = '[0-9]{1,2}[.][0-9]{1,3}(?:[.][0-9]{1,4})?';
const publicReleaseResource = new RegExp(`^/${LOCALE_PART}/releases(?:/(?:${releaseVersion}|feed[.]xml))?$`);
/**
 * Заголовки запроса данных маршрутизатора Next.js (переход по ссылке, предзагрузка Link). Такой ответ лежал бы в кеше под
 * адресом с ?_rsc=..., а сброс снимает только адрес страницы (находка B-I1, решение 0239).
 */
export const ROUTER_DATA_HEADERS = ['rsc', 'next-router-prefetch', 'next-router-state-tree', 'next-router-segment-prefetch'] as const;

type HeaderCondition = { type: 'header' | 'query'; key: string };
type HeaderRule = { source: string; has?: HeaderCondition[]; missing?: HeaderCondition[]; headers: { key: string; value: string }[] };

/**
 * Решение прокси для открытой справки: адрес со строкой запроса или запрос данных маршрутизатора получает no-store для
 * Cloudflare (значение прокси заменяет значение next.config.ts). Параметр _rsc прокси не видит: Next.js убирает его из
 * адреса до прокси, его закрывает правило staticHeaderRules. Остальное: null, прокси заголовок не трогает.
 */
export function edgeCacheOverride(pathname: string, search: string, headers: Headers): string | null {
  // Поиск /kb/search в кеш не попадает вовсе (заголовка у него нет): его прокси не трогает.
  const publicHelp = /^\/[a-z]{2}\/kb(?:\/|$)/.test(pathname) && !/^\/[a-z]{2}\/kb\/search(?:\/|$)/.test(pathname);
  if (!publicHelp && !publicReleaseResource.test(pathname)) return null;
  return search !== '' || ROUTER_DATA_HEADERS.some((name) => headers.has(name)) ? 'no-store' : null;
}

/**
 * Кеш Cloudflare на домене базы (план HDK3, Д7). Правила next.config.ts смотрят на адрес запроса, а короткий адрес домена
 * под них не подходит, поэтому срок ставит прокси по внутренней странице. Набор тот же: страницы справки без поиска,
 * файлов и Markdown, список релизов и релиз; строка запроса и данные маршрутизатора не кешируются.
 */
export function siteEdgeCache(page: string, search: string, headers: Headers): string {
  const cached = new RegExp(`^/${LOCALE_PART}/(?:kb(?:/(?!search(?:/|$)|a/[^/]+/(?:files|markdown)(?:/|$)|a/[^/]+[.]md$).*)?|releases(?:/${releaseVersion})?)$`).test(page);
  return cached && edgeCacheOverride(page, search, headers) === null ? EDGE_CACHE_PUBLIC : 'no-store';
}

export function staticHeaderRules(locales: readonly string[]): HeaderRule[] {
  if (!locales.every((locale) => /^[a-z]{2}$/.test(locale))) throw new Error('CSP: код языка из двух строчных букв');
  // Без точки после embed: адрес с расширением файла прокси не обрабатывает (matcher в src/proxy.ts), frame-ancestors
  // по ключу ему никто не поставит, поэтому он сохраняет статический запрет (замечание M4 проверки M6). У страниц
  // виджета точек в адресе нет.
  const embed = `(?:(?:${locales.join('|')})/)?embed(?:/[^.]*)?`;
  const siteChat = `(?:(?:${locales.join('|')})/)?embed/site-chat`;
  const [csp, ...common] = STATIC_SECURITY_HEADERS;
  // Страницы виджета и мобильного приложения (план M6, задачи 4 и 7): без Referer. Правило стоит ниже общего, и Next.js
  // берёт его значение того же заголовка. Загрузчик виджета: кеш 5 минут, данных клиентов в нём нет (решение 9).
  const widgetPages = `(?:${locales.join('|')})/(?:embed|m)(?:/.*)?`;
  // Открытая справка (веха K3, задача Г4; решение 0233): /{язык}/kb и всё под ним. Срок в кеше получают только страницы
  // (HTML): без поиска /kb/search (K4, ответ зависит от запроса, 18.10, п. 7), без файлов статьи /kb/a/*/files/* и без
  // ленты feed.xml (решение 0239, находка B-I1). Файлы статьи сброс по адресу страницы не снимает; ленте срок ставит её
  // обработчик, только адресу без строки запроса.
  const languages = `(?:${locales.join('|')})`;
  const publicHelp = `${languages}/kb(?:/.*)?`;
  const publicHelpPages = `${languages}/kb(?:/(?!search(?:/|$)|feed\\.xml$|a/[^/]+/files(?:/|$)).*)?`;
  const articleFiles = `${languages}/kb/a/[^/]+/files(?:/.*)?`;
  const releasePages = `${languages}/releases(?:/${releaseVersion})?`;
  const releasesAndFeed = `${languages}/releases(?:/(?:${releaseVersion}|feed[.]xml))?`;
  const routerData: HeaderCondition[] = [...ROUTER_DATA_HEADERS.map((key) => ({ type: 'header' as const, key })), { type: 'query', key: '_rsc' }];
  const noEdge = [{ key: EDGE_CACHE_HEADER, value: 'no-store' }];
  return [
    { source: '/:path*', headers: [...common] },
    { source: '/api/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
    { source: `/:path(${languages}/(?!kb(?:/|$)|releases(?:/|$)).*)`, headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
    { source: `/:path((?!${embed}$).*)`, headers: [csp] },
    { source: `/:path(${embed})`, headers: [EMBED_STATIC_CSP] },
    { source: `/:path(${widgetPages})`, headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
    { source: '/widget/v1/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=300' }] },
    // Микрофон только чату сайта (VC1-4, решение 0444): голосовое после передачи сотруднику. Остальным страницам запрет.
    { source: `/:path(${siteChat})`, headers: [{ key: 'Permissions-Policy', value: SITE_CHAT_PERMISSIONS }] },
    // API отвечает данными пользователя или по запросу: ни браузер, ни Cloudflare их не хранят (K-T4). Значение правила
    // сильнее заголовка, который поставил обработчик, поэтому проверки готовности /api/ready и /api/ready/worker из него
    // исключены: их обработчики сами отвечают no-store (этап 1, ready-worker.spec.ts), и значение для внешней проверки
    // доступности остаётся прежним (решение 0239). Что каждый адрес API отвечает no-store, сверяет kb-cache.spec.ts.
    { source: '/api/:path((?!ready(?:/worker)?$).*)', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] },
    // Кеш Cloudflare только для страниц открытой справки и только на 5 минут: заголовок читает только Cloudflare (раньше
    // Cache-Control) и браузеру его не передаёт, браузер получает обычный ответ страницы без хранения. Кешировать ли
    // ответ вообще, решает правило Cloudflare по перечню путей и коду ответа (только 200): docs/ops/cloudflare-kb-cache.md.
    // Ключ "не кешировать" у всего остального двойной: заголовка нет, и правило путей их не называет. Запрос данных
    // маршрутизатора, файл статьи: явный no-store. Адрес со строкой запроса: no-store ставит прокси (edgeCacheOverride).
    { source: `/:path(${publicHelpPages}|${releasePages})`, missing: routerData, headers: [{ key: EDGE_CACHE_HEADER, value: EDGE_CACHE_PUBLIC }] },
    ...routerData.map((condition) => ({ source: `/:path(${publicHelp}|${releasesAndFeed})`, has: [condition], headers: noEdge })),
    { source: `/:path(${articleFiles})`, headers: noEdge },
    { source: `/:path(${languages}/kb/a/[^/]+(?:[.]md|/markdown))`, headers: [...noEdge, { key: 'X-Robots-Tag', value: 'noindex, follow' }] },
  ];
}
