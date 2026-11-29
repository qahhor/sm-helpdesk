import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';

// Фильтры списка статей /agent/kb (веха K1, задача 9; ТЗ 18.9): обычная форма GET, работает и без скриптов. Значения
// проверяет страница и ещё раз схема модуля hdk; раздел другого пространства фильтр просто не найдёт. Веха K2:
// флажок "Требуют проверки" (пометка актуальности, KB-21).

export type KbFilterValues = { spaceCode: string; sectionId: string; type: string; locale: string; ownerId: string; q: string; verify?: boolean };
export type KbFilterOption = { value: string; label: string };
export type KbFilterLabels = { label: string; q: string; space: string; section: string; type: string; locale: string; owner: string; verify?: string; any: string; apply: string; reset: string };

export function KbFilters({
  values,
  spaces,
  sections,
  types,
  locales,
  owners,
  labels,
}: {
  values: KbFilterValues;
  spaces: KbFilterOption[];
  /** Разделы по пространствам: optgroup на пространство, путь раздела "Родитель / раздел". */
  sections: { label: string; options: KbFilterOption[] }[];
  types: KbFilterOption[];
  locales: KbFilterOption[];
  owners: KbFilterOption[];
  labels: KbFilterLabels;
}) {
  return (
    <form method="get" role="search" aria-label={labels.label} className="grid gap-3 tablet:grid-cols-3 laptop:grid-cols-6" data-testid="kb-filters">
      <div className="flex flex-col gap-1 tablet:col-span-3 laptop:col-span-6">
        <Label htmlFor="kb-q">{labels.q}</Label>
        <Input id="kb-q" name="q" type="search" defaultValue={values.q} maxLength={200} autoComplete="off" />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-space">{labels.space}</Label>
        <Select id="kb-space" name="space" defaultValue={values.spaceCode}>
          <option value="">{labels.any}</option>
          {spaces.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-section">{labels.section}</Label>
        <Select id="kb-section" name="section" defaultValue={values.sectionId}>
          <option value="">{labels.any}</option>
          {sections.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-type">{labels.type}</Label>
        <Select id="kb-type" name="type" defaultValue={values.type}>
          <option value="">{labels.any}</option>
          {types.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-locale">{labels.locale}</Label>
        <Select id="kb-locale" name="lang" defaultValue={values.locale}>
          <option value="">{labels.any}</option>
          {locales.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-owner">{labels.owner}</Label>
        <Select id="kb-owner" name="owner" defaultValue={values.ownerId}>
          <option value="">{labels.any}</option>
          {owners.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      {labels.verify && (
        <label className="flex min-h-control-small items-center gap-2 self-end text-sm">
          <input type="checkbox" name="verify" value="1" defaultChecked={values.verify === true} className="size-4 accent-primary" />
          {labels.verify}
        </label>
      )}
      <div className="flex items-end gap-2">
        <Button type="submit" variant="secondary">
          {labels.apply}
        </Button>
      </div>
    </form>
  );
}
