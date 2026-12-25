'use client';

import { type ComponentProps, createContext, type ReactNode, useCallback, useContext } from 'react';
import { type SiteAddress, shortSitePath } from '@/modules/hdk/api/search-paths';

// Свой домен базы (план HDK3, Д4): на нём ссылки справки короче, а вход и кабинет ведут на портал. Построители адресов
// прежние (urls.ts), укорачивает только место вывода: ReaderLink, SiteAnchor и переходы строки поиска. На портале
// адрес сайта не задан, и ссылки не меняются.

const Context = createContext<SiteAddress | null>(null);

export function SiteAddressProvider({ site, children }: { site: SiteAddress | null; children: ReactNode }) {
  return <Context value={site}>{children}</Context>;
}

export const useSiteAddress = (): SiteAddress | null => useContext(Context);

/** Адрес для показа на этом узле. */
export function useSitePath(): (path: string) => string {
  const site = useContext(Context);
  return useCallback((path: string) => (site ? shortSitePath(path, site) : path), [site]);
}

/** Обычная ссылка с адресом для этого узла. portal: статья любой базы, на домене её адрес ведёт через портал. */
export function SiteAnchor({ href, portal = false, ...props }: Omit<ComponentProps<'a'>, 'href'> & { href: string; portal?: boolean }) {
  const site = useContext(Context);
  const path = useSitePath();
  return <a href={site && portal && href.startsWith('/') ? `${site.portal.replace(/\/+$/, '')}${href}` : path(href)} {...props} />;
}
