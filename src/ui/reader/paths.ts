// Адреса оболочки открытой справки, которые зависят от адреса страницы в браузере (веха K3, задача Б1). Чистые
// функции: их берут клиентские компоненты шапки и модульный тест. Адреса статей и разделов строит только
// src/modules/hdk/urls.ts; здесь адрес не собирается из номера и slug, а переписывается готовый.

const PAGE = /^\/kb\/(a|s)\/([1-9][0-9]{0,11})(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?(\/.*)?$/;

/**
 * Та же страница справки на другом языке. path: адрес без языка (/kb/a/12-ostatki). У статьи и раздела slug на каждом
 * языке свой, поэтому ссылка ведёт на адрес с одним номером, а страница сама перенаправит на действующий адрес.
 */
export function readerPathInLocale(locale: string, path: string, search?: Pick<URLSearchParams, 'get'>): string {
  const q = path === '/kb/search' ? search?.get('q')?.trim() : undefined;
  if (q) return `/${locale}/kb/search?${new URLSearchParams({ q })}`;
  const page = PAGE.exec(path);
  const rest = page ? `/kb/${page[1]}/${page[2]}${page[3] ?? ''}` : path;
  return rest === '/' ? `/${locale}` : `/${locale}${rest}`;
}

/**
 * Куда вести после входа со страницы открытой справки: та же статья или раздел в кабинете (/help/...), где клиент
 * видит и клиентские статьи. Остальные адреса справки ведут на главную справки кабинета. Адрес без языка.
 */
export function cabinetPathOf(path: string): string {
  const page = /^\/kb\/(a|s)\/([1-9][0-9]{0,11}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?)$/.exec(path);
  return page ? `/help/${page[1]}/${page[2]}` : '/help';
}

/** Адрес входа клиента с возвратом в кабинет на ту же страницу справки. */
export function signInPathOf(locale: string, path: string): string {
  return `/${locale}/login?next=${encodeURIComponent(`/${locale}${cabinetPathOf(path)}`)}`;
}
