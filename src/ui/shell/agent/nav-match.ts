// Текущая группа и пункт меню рабочего места по адресу страницы (план U1, решение 1; решение 0299). Без данных меню:
// модуль идёт в скрипты панели, описание меню (nav-config.ts) остаётся на сервере.

export type NavMatchGroup = { key: string; items: readonly { key: string; match: readonly string[] }[] };

/** Адрес страницы относится к разделу: тот же адрес или вложенный. Запрос и якорь раздела не учитываются. */
export function isUnder(pathname: string, href: string): boolean {
  const base = href.split(/[?#]/)[0] ?? href;
  return pathname === base || pathname.startsWith(`${base}/`);
}

/** Группа и пункт, чей адрес ближе всего к странице (самый длинный подходящий). null: страница вне групп меню. */
export function matchNav(pathname: string, groups: readonly NavMatchGroup[]): { group: string; item: string } | null {
  let best: { group: string; item: string; length: number } | null = null;
  for (const group of groups)
    for (const item of group.items)
      for (const href of item.match)
        if (isUnder(pathname, href) && (!best || href.length > best.length)) best = { group: group.key, item: item.key, length: href.length };
  return best ? { group: best.group, item: best.item } : null;
}
