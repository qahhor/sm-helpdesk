import { RELEASE_KINDS, type ReleaseFilter } from '@/modules/hdk/api/constants';
import { FilterChips } from '@/ui/components/FilterChips';

/** Отбор выпусков по виду пункта и модулю (план HDK3, Г1): обычные ссылки, вид и модуль действуют вместе. */
export function ReleaseFilters({ base, find, filter, modules, labels }: { base: string; find: string; filter: ReleaseFilter; modules: readonly { moduleId: string; name: string }[]; labels: Record<string, string> }) {
  const href = (next: Partial<ReleaseFilter>) => {
    const { kind, module } = { ...filter, ...next };
    const params = new URLSearchParams({ ...(find ? { find } : {}), ...(kind ? { kind } : {}), ...(module ? { module } : {}) }).toString();
    return params ? `${base}?${params}` : base;
  };
  return (
    <div className="flex flex-col gap-2" data-testid="release-filters">
      <FilterChips label={labels.filterKind!} current={filter.kind ?? 'all'} items={[{ key: 'all', href: href({ kind: null }), label: labels.all! }, ...RELEASE_KINDS.map((kind) => ({ key: kind, href: href({ kind }), label: labels[kind]! }))]} />
      {modules.length > 1 && (
        <FilterChips label={labels.filterModule!} current={filter.module ?? 'all'} items={[{ key: 'all', href: href({ module: null }), label: labels.allModules! }, ...modules.map((item) => ({ key: item.moduleId, href: href({ module: item.moduleId }), label: item.name }))]} />
      )}
    </div>
  );
}
