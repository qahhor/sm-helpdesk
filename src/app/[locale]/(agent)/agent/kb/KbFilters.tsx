import { Search as SearchIcon } from 'lucide-react';
import { cn } from '@/ui/cn';
import { FilterPill, PILL, PILL_OFF, PILL_ON, PILL_SELECT } from '@/ui/components/FilterPill';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';

// Фильтры списка статей /agent/kb (веха K1, задача 9; ТЗ 18.9): обычная форма GET, работает и без скриптов. Значения
// проверяет страница и ещё раз схема модуля hdk; раздел другого пространства фильтр просто не найдёт. Веха K2:
// флажок "Требуют проверки" (пометка актуальности, KB-21). Холст БЗ2 (план U2, шаг U2-12в; решение 0389, пункт 22):
// как в очереди: строка поиска со значком и "Показать", под ней строка фильтров пилюлями (подпись скрыта, пустое значение называет
// фильтр, выбранный подсвечен) и переключатель "Требуют проверки". Блока "Ещё фильтры" нет, строка переносится.

export type KbFilterValues = { spaceCode: string; sectionId: string; type: string; locale: string; ownerId: string; q: string; verify?: boolean };
export type KbFilterOption = { value: string; label: string };
/** more больше не показывается (шаг U2-12в): ключ остаётся в переводах для прежних вызовов. */
export type KbFilterLabels = { label: string; more?: string; q: string; space: string; section: string; type: string; locale: string; owner: string; verify?: string; any: string; apply: string; reset: string };

function Choice({ id, name, label, value, options }: { id: string; name: string; label: string; value: string; options: KbFilterOption[] }) {
  return (
    <FilterPill id={id} label={label} active={value !== ''}>
      <Select id={id} name={name} defaultValue={value} className={PILL_SELECT}>
        <option value="">{label}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </FilterPill>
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
  return (
    <form method="get" role="search" aria-label={labels.label} className="flex flex-col gap-2" data-testid="kb-filters">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex min-w-56 flex-1 basis-64">
          <label htmlFor="kb-q" className="sr-only">
            {labels.q}
          </label>
          <SearchIcon className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id="kb-q" name="q" type="search" defaultValue={values.q} maxLength={200} autoComplete="off" placeholder={labels.q} className="ps-9" />
        </div>
        <SubmitButton variant="secondary">{labels.apply}</SubmitButton>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Choice id="kb-space" name="space" label={labels.space} value={values.spaceCode} options={spaces} />
        <FilterPill id="kb-section" label={labels.section} active={values.sectionId !== ''}>
          <Select id="kb-section" name="section" defaultValue={values.sectionId} className={PILL_SELECT}>
            <option value="">{labels.section}</option>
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
        </FilterPill>
        <Choice id="kb-type" name="type" label={labels.type} value={values.type} options={types} />
        <Choice id="kb-locale" name="lang" label={labels.locale} value={values.locale} options={locales} />
        <Choice id="kb-owner" name="owner" label={labels.owner} value={values.ownerId} options={owners} />
        {labels.verify && (
          <label className={cn(PILL, values.verify ? PILL_ON : PILL_OFF, 'cursor-pointer gap-2 px-3 font-semibold')}>
            <Checkbox name="verify" value="1" defaultChecked={values.verify === true} className="outline-none" />
            {labels.verify}
          </label>
        )}
      </div>
    </form>
  );
}
