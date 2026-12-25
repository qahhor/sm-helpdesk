import createMiddleware from 'next-intl/middleware';
import { type NextRequest, NextResponse } from 'next/server';
import { localeFromCookies } from '@/i18n/locales';
import { localizedPath, resolveLocale } from '@/i18n/resolve-locale';
import { routing } from '@/i18n/routing';
import { baseHostOf, siteBaseUrl, siteRequest } from '@/modules/hdk/api/search-paths';
import { sessionCookieRefresh } from '@/modules/hdu/api/session-cookie';
import { buildCsp, createNonce, CSP_HEADER, EDGE_CACHE_HEADER, edgeCacheOverride, isVideoPagePath, siteSearchOrigins, storageOriginOf } from '@/security/csp';
import { EMBED_KEY_PARAM, embedAncestors, isEmbedPath, isSiteSearchPath, isWidgetPath, siteWidgetAncestors } from '@/security/embed-frame';
import { NOINDEX_HEADER, publicIndexingOf } from '@/security/indexing';
import { isPublicPath } from '@/security/public-paths';

// Выполняется перед каждым запросом страницы (в Next.js 16 файл называется proxy, раньше middleware).
// 1. Адрес без языка или с неподдерживаемым языком перенаправляется на язык посетителя (FR-I18N-06).
// 2. Для страницы создаётся одноразовый код и политика CSP (ТЗ 14.4).
// 3. Приложению передаётся путь запроса: по нему страница входа знает, куда вернуть человека.
// 4. На запросе страницы кука сессии ставится заново на 30 дней (FR-ID-10). В базу прокси не ходит:
//    действительна ли сессия, решает только база. На страницах открытой зоны кука не трогается (ТЗ 18.10), а запрос
//    уходит странице без заголовка cookie (решение 12 плана K3).
// 5. Страницы виджета /{язык}/embed встраиваются только адресами сервера Smartup, чей ключ встраивания стоит в адресе
//    (план M6, задача 3, решение 6); чат и поиск справки для сайтов с ключом виджета только адресами сайтов этого
//    виджета (план EXT1-3); остальные страницы нигде. Страницы виджета и мобильного приложения (/{язык}/m)
//    сессию портала не используют: прокси не продлевает её куку и не передаёт куки странице (решение 1 плана M6).
// 6. Страницы статей (решение клиента, решение на рабочем месте и предпросмотр) пускают в рамку кадр видео YouTube без
//    cookie и Vimeo (решение 0209): остальные страницы нет.
// 7. Запрос на свой домен базы знаний обслуживает baseDomain: только открытая зона (план HDK3, Д4).

const withLocale = createMiddleware(routing);
/** Заголовок языка next-intl (shared/constants): переписанному адресу язык передаёт прокси. */
const HEADER_LOCALE_NAME = 'X-NEXT-INTL-LOCALE';

/** Адрес с испорченной последовательностью %XX: Next.js отвечает на него ошибкой 500 ещё до страницы. */
function isMalformedPath(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return false;
  } catch {
    return true;
  }
}

const isLocalPortal = (hubUrl: string | undefined): boolean => {
  try {
    return ['localhost', '127.0.0.1'].includes(new URL(hubUrl ?? '').hostname);
  } catch {
    return false;
  }
};

/** Адреса рамки страницы для сайтов: виджета по его ключу, иначе общий список сайтов. */
async function siteFrameAncestors(key: string | null, general: () => string[]): Promise<string[]> {
  const own = key === null ? [] : await siteWidgetAncestors(key);
  return own.length > 0 ? own : general();
}

/**
 * Политика страницы. Страница виджета с ключом встраивания: frame-ancestors адресами этого сервера, иначе 'none'.
 * Адрес, который политика не принимает (испорченная строка реестра), запрещает встраивание, а не ломает страницу.
 */
async function pageCsp(request: NextRequest, nonce: string): Promise<string> {
  const base = {
    nonce,
    dev: process.env.NODE_ENV === 'development',
    storageOrigin: storageOriginOf(process.env),
    videoFrames: isVideoPagePath(request.nextUrl.pathname),
  };
  if (!isEmbedPath(request.nextUrl.pathname)) return buildCsp(base);
  try {
    const allowLoopbackAncestors = isLocalPortal(process.env.HUB_URL);
    const key = request.nextUrl.searchParams.get(EMBED_KEY_PARAM);
    // Страницы для сайтов (решение 0342, уточнение 12.12): ключ действующего чата сайта даёт адреса этого виджета;
    // без ключа и с ключом, который не принадлежит чату сайта (ключ сервера Smartup, неизвестный, выключенный),
    // общий список сайтов. Ключ ничего не добавляет к тому, что разрешено без ключа.
    const frameAncestors = isSiteSearchPath(request.nextUrl.pathname)
      ? await siteFrameAncestors(key, () => siteSearchOrigins(process.env.SITE_SEARCH_EMBED_ORIGINS, allowLoopbackAncestors))
      : await embedAncestors(key);
    return buildCsp({ ...base, frameAncestors, allowLoopbackAncestors });
  } catch {
    return buildCsp(base);
  }
}

/**
 * Запрос на домен базы (план HDK3, Д4): только страницы открытой зоны, короткий адрес переписывается на прежнюю
 * страницу. Вход, кабинет, рабочее место и виджет на нём "не найдены", куки не читаются. Есть ли за доменом база,
 * решают страницы по таблице hdk_help_sites: прокси в базу не ходит.
 */
async function baseDomain(request: NextRequest, origin: string): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const target = isMalformedPath(pathname) ? null : siteRequest(pathname);
  if (target && 'redirect' in target) return NextResponse.redirect(new URL(`${target.redirect}${search}`, origin), 308);
  const locale = pathname.split('/')[1]!;
  const page = target?.rewrite ?? `/${locale}/kb/not-found/not-found`;
  const nonce = createNonce();
  const csp = buildCsp({ nonce, dev: process.env.NODE_ENV === 'development', storageOrigin: storageOriginOf(process.env), videoFrames: isVideoPagePath(page) });
  const headers = new Headers(request.headers);
  headers.delete('cookie');
  headers.set('x-nonce', nonce);
  headers.set('x-hub-path', `${page}${search}`);
  headers.set(HEADER_LOCALE_NAME, locale);
  headers.set(CSP_HEADER.toLowerCase(), csp);
  const url = request.nextUrl.clone();
  url.pathname = page;
  const response = NextResponse.rewrite(url, { request: { headers } });
  response.headers.set(CSP_HEADER, csp);
  const edge = target ? edgeCacheOverride(page, search, request.headers) : 'no-store';
  if (edge) response.headers.set(EDGE_CACHE_HEADER, edge);
  if (!publicIndexingOf(process.env)) response.headers.set(NOINDEX_HEADER.key, NOINDEX_HEADER.value);
  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const domain = baseHostOf(request.headers.get('host'), process.env.HUB_DOMAIN);
  const target = localizedPath(request.nextUrl.pathname, () =>
    resolveLocale({
      userPref: localeFromCookies(request.cookies),
      acceptLanguage: request.headers.get('accept-language'),
    }),
  );
  const origin = domain ? siteBaseUrl(process.env.HUB_URL ?? `https://${domain}`, domain) : '';
  if (target) {
    const url = request.nextUrl.clone();
    url.pathname = target;
    // На домене базы узел берётся из запроса, а не из адреса сервера за Caddy.
    return NextResponse.redirect(domain ? new URL(`${target}${request.nextUrl.search}`, origin) : url, 307);
  }
  if (domain) return baseDomain(request, origin);

  // Испорченный адрес: Next.js разбирает его ещё до страницы и отвечает ошибкой 500, внутренняя перезапись
  // не помогает. Перенаправляем на страницу "не найдено" того же языка (код 404). Адрес без языка к этому
  // месту уже перенаправлен на адрес с языком.
  if (isMalformedPath(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = `/${request.nextUrl.pathname.split('/')[1]}/not-found`;
    url.search = '';
    return NextResponse.redirect(url, 307);
  }

  const nonce = createNonce();
  const csp = await pageCsp(request, nonce);
  const widget = isWidgetPath(request.nextUrl.pathname);
  const open = isPublicPath(request.nextUrl.pathname);
  // Страница виджета не видит сессию портала, даже если кука есть в браузере (раздел "На что смотреть", пункт 6).
  // Страница открытой зоны не получает кук вовсе (решение 12 плана K3): ответ не может зависеть от сессии, даже если
  // в страницу по ошибке попадёт её чтение, и в кеш Cloudflare не ляжет страница одного человека. Язык и тему
  // открытая страница берёт из адреса и из браузера.
  if (widget || open) request.headers.delete('cookie');

  // Приложение получает код только от прокси: значения, присланные клиентом, затираются.
  // Next.js берёт код для своих скриптов из заголовка политики в запросе.
  request.headers.set('x-nonce', nonce);
  // Путь запроса для возврата после входа. Страницы сервера адреса запроса не видят, поэтому его передаёт прокси.
  request.headers.set('x-hub-path', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  request.headers.delete('content-security-policy');
  request.headers.set(CSP_HEADER.toLowerCase(), csp);

  const response = withLocale(request);
  response.headers.set(CSP_HEADER, csp);
  // Открытая справка со строкой запроса или запрос данных маршрутизатора: в кеш Cloudflare не кладётся, сброс по адресу
  // страницы такой ключ не снимает (решение 0239). Значение прокси заменяет значение next.config.ts.
  const edge = edgeCacheOverride(request.nextUrl.pathname, request.nextUrl.search, request.headers);
  if (edge) response.headers.set(EDGE_CACHE_HEADER, edge);
  // Стенд (PUBLIC_INDEXING=false, план KB1, решение 9): ни одна страница не индексируется. Значение прокси заменяет
  // X-Robots-Tag из next.config.ts; /api его уже несёт, robots.txt ставит сам обработчик.
  if (!publicIndexingOf(process.env)) response.headers.set(NOINDEX_HEADER.key, NOINDEX_HEADER.value);
  // Только чтение страницы: ответ на серверное действие (POST) может как раз удалять куку при выходе.
  if (request.method === 'GET' && !open && !widget) {
    const refresh = sessionCookieRefresh(request.headers.get('cookie'));
    if (refresh) response.headers.append('set-cookie', refresh);
  }
  return response;
}

export const config = {
  // Страницы портала. Не затрагиваются обработчики /api/, служебные адреса /_next/ и файлы интерфейса
  // (по списку расширений). Адрес с точкой в имени (/ru/users/john.doe) это страница, он идёт через прокси.
  matcher: ['/((?!api/|_next/|.*\\.(?:ico|png|jpg|jpeg|gif|webp|svg|woff2|css|js|map|txt|xml|json|webmanifest)$).*)'],
};
