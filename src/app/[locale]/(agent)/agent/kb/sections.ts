// Левая колонка базы знаний (план U1, решение 1; аудит 08.12.2026, Н-04; решение 0305): подразделы тремя группами
// вместо строки из 14 ссылок под заголовком. Пункт показывается, если его страница откроется сотруднику: min это
// наименьший наибольший уровень в пространствах (KB_LEVELS: 1 читатель, 2 автор, 5 управляющий), как проверяют сами
// страницы. Статьи, мои задачи, комментарии и переводы страницы открывают любому сотруднику.

export const KB_NAV = [
  {
    key: 'work',
    items: [
      { key: 'articles', href: '/agent/kb', min: 0 },
      { key: 'tasks', href: '/agent/kb/tasks', min: 0 },
      { key: 'comments', href: '/agent/kb/comments', min: 0 },
      { key: 'attention', href: '/agent/kb/attention', min: 2 },
      { key: 'gaps', href: '/agent/kb/gaps', min: 2 },
    ],
  },
  {
    key: 'materials',
    items: [
      { key: 'templates', href: '/agent/kb/templates', min: 1 },
      { key: 'blocks', href: '/agent/kb/blocks', min: 1 },
      { key: 'media', href: '/agent/kb/media', min: 1 },
      { key: 'translations', href: '/agent/kb/translations', min: 0 },
      { key: 'glossary', href: '/agent/kb/glossary', min: 1 },
    ],
  },
  {
    key: 'manage',
    items: [
      { key: 'spaces', href: '/agent/kb/spaces', min: 5 },
      { key: 'imports', href: '/agent/kb/imports', min: 5 },
      { key: 'links', href: '/agent/kb/links', min: 1 },
    ],
  },
] as const;

export type KbNavGroupKey = (typeof KB_NAV)[number]['key'];
export type KbNavKey = (typeof KB_NAV)[number]['items'][number]['key'];

/** Группы и пункты для наибольшего уровня сотрудника в пространствах; пустые группы не показываются. */
export function kbNavFor(maxLevel: number): { key: KbNavGroupKey; items: { key: KbNavKey; href: string }[] }[] {
  return KB_NAV.map((group) => ({
    key: group.key,
    items: group.items.filter((item) => maxLevel >= item.min).map((item) => ({ key: item.key, href: item.href })),
  })).filter((group) => group.items.length > 0);
}
