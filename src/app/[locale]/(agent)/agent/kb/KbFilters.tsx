
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';

import { SubmitButton } from '@/ui/components/SubmitButton';
// Фильтры списка статей /agent/kb (веха K1, задача 9; ТЗ 18.9): обычная форма GET, работает и без скриптов. Значения
// проверяет страница и ещё раз схема модуля hdk; раздел другого пространства фильтр просто не найдёт. Веха K2:
// флажок "Требуют проверки" (пометка актуальности, KB-21). U1-5 (решение 0305): одна строка на широком экране (поиск,
// пространство, раздел, вид, "Показать"), редкие отборы (язык, владелец, "Требуют проверки") в раскрывающемся блоке "Ещё
// фильтры", он открыт, если один из них задан.

export type KbFilterValues = { spaceCode: string; sectionId: string; type: string; locale: string; ownerId: string; q: string; verify?: boolean };
export type KbFilterOption = { value: string; label: string };
export type KbFilterLabels = { label: string; more: string; q: string; space: string; section: string; type: string; locale: string; owner: string; verify?: string; any: string; apply: string; reset: string };

function Choice({ id, name, label, any, value, options }: { id: string; name: string; label: string; any: string; value: string; options: KbFilterOption[] }) {
  return (
    <div className="flex w-full flex-col gap-1 tablet:w-48">
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} name={name} defaultValue={value}>
        <option value="">{any}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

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
  const moreSet = Boolean(values.locale || values.ownerId || values.verify);
  return (
    <form method="get" role="search" aria-label={labels.label} className="flex flex-col gap-2" data-testid="kb-filters">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <Label htmlFor="kb-q">{labels.q}</Label>
          <Input id="kb-q" name="q" type="search" defaultValue={values.q} maxLength={200} autoComplete="off" />
        </div>
        <Choice id="kb-space" name="space" label={labels.space} any={labels.any} value={values.spaceCode} options={spaces} />
        <div className="flex w-full flex-col gap-1 tablet:w-48">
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
        <Choice id="kb-type" name="type" label={labels.type} any={labels.any} value={values.type} options={types} />
        <SubmitButton variant="secondary">
          {labels.apply}
        </SubmitButton>
      </div>
      <details className="group" open={moreSet}>
        <summary className="inline-flex min-h-control-small cursor-pointer items-center text-sm font-medium text-link">{labels.more}</summary>
        <div className="flex flex-wrap items-end gap-3 pt-2">
          <Choice id="kb-locale" name="lang" label={labels.locale} any={labels.any} value={values.locale} options={locales} />
          <Choice id="kb-owner" name="owner" label={labels.owner} any={labels.any} value={values.ownerId} options={owners} />
          {labels.verify && (
            <label className="flex min-h-control-small items-center gap-2 text-sm">
              <input type="checkbox" name="verify" value="1" defaultChecked={values.verify === true} className="size-4 accent-primary" />
              {labels.verify}
            </label>
          )}
        </div>
      </details>
    </form>
  );
}