// Модуль hdk: отбор релизов читателя (план HDK3, Г1). Чистые функции без базы: параметры адреса и порядок групп.

export const RELEASE_KINDS = ['new', 'improved', 'fixed'] as const;
export type ReleaseKind = (typeof RELEASE_KINDS)[number];
export type ReleaseFilter = { kind: ReleaseKind | null; module: string | null };
type Row = { kinds: readonly ReleaseKind[]; moduleIds: readonly string[] };

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Отбор из адреса: незнакомое значение не отбирает ничего. */
export function releaseFilterOf(params: { kind?: unknown; module?: unknown }): ReleaseFilter {
  const kind = RELEASE_KINDS.find((item) => item === params.kind) ?? null;
  return { kind, module: typeof params.module === 'string' && UUID.test(params.module) ? params.module.toLowerCase() : null };
}

export function filterReleases<T extends Row>(items: readonly T[], filter: ReleaseFilter): T[] {
  return items.filter((item) => (!filter.kind || item.kinds.includes(filter.kind)) && (!filter.module || item.moduleIds.includes(filter.module)));
}

/** Пункты группами "новое, улучшено, исправлено"; внутри группы порядок прежний, пустых групп нет. */
export function groupReleaseItems<T extends { kind: ReleaseKind }>(items: readonly T[]): { kind: ReleaseKind; items: T[] }[] {
  return RELEASE_KINDS.map((kind) => ({ kind, items: items.filter((item) => item.kind === kind) })).filter((group) => group.items.length > 0);
}
