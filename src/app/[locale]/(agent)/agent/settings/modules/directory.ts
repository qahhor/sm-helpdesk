import { filterList, listQuery } from '@/lib/list-search';
import type { ModuleDirectoryRow } from '@/modules/hdr/api/modules';

// Экран "Модули продукта" (FR-ADM-04; план HDR2, 0.1): отбор списка в адресе и допустимые родители.

export const MODULES_PATH = '/agent/settings/modules';
export const VIEWS = ['active', 'hidden', 'untranslated'] as const;
export type View = (typeof VIEWS)[number];
export type Filters = { view: View; find: string };

export function readFilters(input: object): Filters {
  const view = 'view' in input ? input.view : undefined;
  return { view: VIEWS.find((value) => value === view) ?? 'active', find: listQuery(input) };
}

export function queryFor(filters: Filters, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (filters.view !== 'active') params.set('view', filters.view);
  if (filters.find) params.set('find', filters.find);
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  return params.size ? '?' + params : '';
}

/** Языки, на которых клиент увидит русское название: перевода нет. */
export const missingLanguages = (name: ModuleDirectoryRow['name']) => (['uz', 'en'] as const).filter((lang) => !name[lang]?.trim());

export function moduleDirectory(rows: ModuleDirectoryRow[], { view, find }: Filters) {
  const found = filterList(rows, find, (row) => [row.name.ru, row.name.uz, row.name.en, row.code]);
  const views: Record<View, ModuleDirectoryRow[]> = {
    active: found.filter((row) => row.state === 'active'),
    hidden: found.filter((row) => row.state === 'passive'),
    untranslated: found.filter((row) => row.state === 'active' && missingLanguages(row.name).length > 0),
  };
  return { rows: views[view], counts: { active: views.active.length, hidden: views.hidden.length, untranslated: views.untranslated.length } };
}

/** Родители для поля выбора: без самого модуля и вложенных в него. Скрытый остаётся, только если уже выбран. */
export function parentChoices<T extends Pick<ModuleDirectoryRow, 'moduleId' | 'parentId' | 'state'>>(rows: readonly T[], current: Pick<ModuleDirectoryRow, 'moduleId' | 'parentId'> | null): T[] {
  const inside = new Set(current ? [current.moduleId] : []);
  for (let size = -1; size !== inside.size; ) {
    size = inside.size;
    for (const row of rows) if (row.parentId && inside.has(row.parentId)) inside.add(row.moduleId);
  }
  return rows.filter((row) => !inside.has(row.moduleId) && (row.state === 'active' || row.moduleId === current?.parentId));
}
