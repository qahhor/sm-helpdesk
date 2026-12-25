// Меню базы знаний (план HDK3, часть А, У2-У5; прежде план U1, решение 0305: 13 пунктов в трёх группах). Пять пунктов
// колонки, внутри пункта вкладки. Пункт ведёт на первую открытую сотруднику вкладку; вкладка видна, если её страница
// ему нужна: min это наименьший наибольший уровень в пространствах (KB_LEVELS: 1 читатель, 2 автор, 3 рецензент, 5
// управляющий). Права проверяют сами страницы, меню только не показывает лишнего: читателю остаются чтение и задачи.

export const KB_NAV = [
  {
    key: 'base',
    items: [
      { key: 'read', href: '/agent/kb/read', min: 0 },
      { key: 'articles', href: '/agent/kb', min: 0 },
    ],
  },
  {
    key: 'tasks',
    items: [
      { key: 'tasks', href: '/agent/kb/tasks', min: 0 },
      { key: 'attention', href: '/agent/kb/attention', min: 2 },
      { key: 'gaps', href: '/agent/kb/gaps', min: 2 },
      { key: 'translations', href: '/agent/kb/translations', min: 2 },
      { key: 'comments', href: '/agent/kb/comments', min: 3 },
    ],
  },
  {
    key: 'materials',
    items: [
      { key: 'templates', href: '/agent/kb/templates', min: 2 },
      { key: 'blocks', href: '/agent/kb/blocks', min: 2 },
      { key: 'media', href: '/agent/kb/media', min: 2 },
      { key: 'glossary', href: '/agent/kb/glossary', min: 2 },
    ],
  },
  { key: 'reports', items: [{ key: 'report', href: '/agent/kb/report', min: 2 }] },
  {
    key: 'settings',
    items: [
      { key: 'spaces', href: '/agent/kb/spaces', min: 5 },
      { key: 'imports', href: '/agent/kb/imports', min: 5 },
      { key: 'tags', href: '/agent/kb/tags', min: 5 },
      { key: 'redirects', href: '/agent/kb/redirects', min: 5, admin: true },
      { key: 'links', href: '/agent/kb/links', min: 2 },
    ],
  },
] as const;

export type KbNavGroupKey = (typeof KB_NAV)[number]['key'];
export type KbNavKey = (typeof KB_NAV)[number]['items'][number]['key'];
export type KbNavGroup = { key: KbNavGroupKey; href: string; items: { key: KbNavKey; href: string }[] };

/** Пункт меню, внутри которого стоит страница. */
export function kbNavGroupOf(key: KbNavKey): KbNavGroupKey {
  return KB_NAV.find((group) => group.items.some((item) => item.key === key))!.key;
}

/** Пункты и их вкладки для наибольшего уровня сотрудника в пространствах; пункт без вкладок не показывается. Вкладки с admin только у администратора. */
export function kbNavFor(maxLevel: number, admin = false): KbNavGroup[] {
  return KB_NAV.flatMap((group) => {
    const items = group.items.filter((item) => maxLevel >= item.min && (admin || !('admin' in item))).map((item) => ({ key: item.key, href: item.href }));
    return items.length > 0 ? [{ key: group.key, href: items[0]!.href, items }] : [];
  });
}
