import { LOCALES } from '@/i18n/locales';

// Адреса экрана перенаправлений (план HDK3, Ж2). Администратор вставляет адрес, как он выглядит в браузере: со схемой и узлом
// портала, с языком или без него. Хранится путь без языка, правила отрезков те же, что у ограничений hdk_redirects_c2 и c3.
// Чистый разбор, база проверяет то же самое.

const PATH = /^\/kb(?:\/[a-z0-9][a-z0-9._-]*)*$/;
const PATH_MAX = 300;
const LOCALE = new RegExp(`^/(?:${LOCALES.join('|')})(?=/|$)`);
/** Адреса, которые отвечают сами: строка с таким путём никогда не сработает. */
const OWN = /^\/kb(?:$|\/(?:a|s)(?:\/|$)|\/(?:search|feed\.xml)$)/;

/** Путь справки без языка или null: чужой узел, строка запроса, адрес вне /kb и недопустимые знаки не принимаются. */
export function helpPath(value: string, hosts: readonly string[]): string | null {
  let path = value.trim();
  if (/^https?:\/\//i.test(path)) {
    if (!URL.canParse(path)) return null;
    const url = new URL(path);
    if (!hosts.includes(url.host) || url.search || url.username || url.password) return null;
    path = url.pathname;
  }
  path = path.replace(LOCALE, '').replace(/(?<=.)\/+$/, '').toLowerCase();
  return path.length <= PATH_MAX && PATH.test(path) ? path : null;
}

/** Прежний адрес: путь справки, который портал не занимает сам. */
export const oldHelpPath = (value: string, hosts: readonly string[]): string | null => {
  const path = helpPath(value, hosts);
  return path && !OWN.test(path) ? path : null;
};

export type RedirectTarget = { article: number } | { path: string };

/** Цель: номер статьи ("125", "№125"), адрес статьи (хранится ссылкой на статью, а не путём) или другой путь справки. */
export function redirectTarget(value: string, hosts: readonly string[]): RedirectTarget | null {
  const number = /^(?:№|#)?\s*(\d{1,12})$/.exec(value.trim());
  if (number) return { article: Number(number[1]) };
  const path = helpPath(value, hosts);
  const article = path && /^\/kb\/a\/(\d{1,12})(?:-|$)/.exec(path);
  return article ? { article: Number(article[1]) } : path ? { path } : null;
}
