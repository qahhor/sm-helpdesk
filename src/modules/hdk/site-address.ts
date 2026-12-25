// Модуль hdk: свой домен базы знаний (план HDK3, Д3-Д5, вариант В1). Чистые правила без базы и без server-only: их
// вызывают прокси, страницы открытой зоны и ссылки в браузере.
//
// Домен базы обслуживает только открытую зону. Адреса на нём короче: /ru/a/12-nazvanie вместо /ru/kb/a/12-nazvanie.
// Внутри страницы прежние, прокси переписывает короткий адрес на них. Какая база стоит за доменом, решает таблица
// hdk_help_sites от имени посетителя, прокси в базу не ходит.

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const DOMAIN = new RegExp(`^(?=.{4,200}$)(?:${LABEL}\\.)+(?:[a-z]{2,63}|localhost)$`);

/** Узел из заголовка Host, если это не портал: возможный домен базы. Портал, localhost, адрес IP и мусор: null. */
export function baseHostOf(header: string | null | undefined, portalHost: string | undefined): string | null {
  const host = (header ?? '').trim().toLowerCase().replace(/:\d{1,5}$/, '');
  if (host === '' || host === portalHost?.toLowerCase() || LOCAL.has(host) || !DOMAIN.test(host)) return null;
  return host;
}

/** Домен из ввода администратора: поддомен без порта и пути, не адрес портала. Не подходит: null. */
export function normalizeSiteDomain(input: string, portalHost: string): string | null {
  const host = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!DOMAIN.test(host) || host === portalHost.toLowerCase()) return null;
  // docs.localhost только у портала на localhost: стенд разработчика и браузерные тесты.
  if (host.endsWith('.localhost')) return LOCAL.has(portalHost) ? host : null;
  // Корень зоны (smartup24.com) не подключается: у него нет записи CNAME.
  return host.split('.').length >= 3 ? host : null;
}

/** Начало адреса сайта базы: протокол портала, у локального портала и его порт. */
export function siteBaseUrl(portalUrl: string, domain: string): string {
  const portal = new URL(portalUrl);
  return `${portal.protocol}//${domain}${portal.port ? `:${portal.port}` : ''}`;
}

const SHORT = /^\/(ru|uz|en)(?:\/(?:(a|s)\/[^/]+(?:\/(?:print|opengraph-image[^/]*|markdown|files\/[^/]+))?|search|opengraph-image[^/]*))?$/;
const AS_IS = /^\/(?:ru|uz|en)\/(?:releases(?:\/[^/]+)?|legal\/[^/]+)$/;
const LONG = /^\/(ru|uz|en)\/kb(\/(?:(?:a|s)\/.+|search))?$/;

/** Что делать с адресом на домене базы: внутренняя страница, перенаправление на короткий адрес или "не найдено" (null). */
export function siteRequest(pathname: string): { rewrite: string } | { redirect: string } | null {
  if (pathname.split('/').some((part) => part === '.' || part === '..')) return null;
  if (AS_IS.test(pathname)) return { rewrite: pathname };
  if (SHORT.test(pathname)) return { rewrite: `/${pathname.slice(1, 3)}/kb${pathname.slice(3)}` };
  const long = LONG.exec(pathname);
  return long ? { redirect: `/${long[1]}${long[2] ?? ''}` } : null;
}

/** Сайт базы на своём домене: код базы (адрес главной на портале) и адрес портала. */
export type SiteAddress = { code: string; portal: string };

/** Ссылка портала как ссылка на домене базы. Вход, кабинет и рабочее место остаются на портале. */
export function shortSitePath(path: string, site: SiteAddress): string {
  if (!/^\/(?:ru|uz|en)(?:[/?#]|$)/.test(path)) return path;
  const cut = path.search(/[?#]/);
  const pathname = cut < 0 ? path : path.slice(0, cut);
  const rest = cut < 0 ? '' : path.slice(cut);
  const locale = pathname.slice(0, 3);
  const inner = pathname.slice(3);
  if (inner === '/kb' || inner === `/kb/${site.code}`) return `${locale}${rest}`;
  if (/^\/kb\/(?:a|s)\/|^\/kb\/search$/.test(inner)) return `${locale}${inner.slice(3)}${rest}`;
  if (inner === '' || /^\/(?:kb|a|s|search|releases|legal)(?:\/|$)/.test(inner)) return path;
  return `${site.portal.replace(/\/+$/, '')}${path}`;
}
