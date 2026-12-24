'use client';

import { useState } from 'react';
import { Link } from '@/i18n/navigation';
import { ChevronDown, ListFilter, Search as SearchIcon, X } from 'lucide-react';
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

export type KbFilterValues = { spaceCode: string; sectionId: string; type: string; locale: string; ownerId: string; q: string; state?: string; verify?: boolean; tagId?: string; moduleId?: string };
export type KbFilterOption = { value: string; label: string };
/** more больше не показывается (шаг U2-12в): ключ остаётся в переводах для прежних вызовов. */
export type KbFilterLabels = { label: string; more?: string; state?: string; placeholder?: string; q: string; space: string; section: string; type: string; locale: string; owner: string; verify?: string; tag?: string; module?: string; any: string; apply: string; reset: string };

function Choice({ id, name, label, value, options }: { id: string; name: string; label: string; value: string; options: KbFilterOption[] }) {
  return (
    <FilterPill id={id} label={label} active={value !== ''} className="min-w-0 max-w-full">
      <Select id={id} name={name} defaultValue={value} className={cn(PILL_SELECT, 'min-w-0 max-w-full')}>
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
  states = [],
  filtered,
  spaces,
  sections,
  types,
  locales,
  owners,
  tags = [],
  modules = [],
  labels,
}: {
  values: KbFilterValues;
  states?: KbFilterOption[];
  filtered?: boolean;
  spaces: KbFilterOption[];
  /** Разделы по пространствам: optgroup на пространство, путь раздела "Родитель / раздел". */
  sections: { code: string; label: string; options: KbFilterOption[] }[];
  types: KbFilterOption[];
  locales: KbFilterOption[];
  owners: KbFilterOption[];
  tags?: KbFilterOption[];
  modules?: KbFilterOption[];
  labels: KbFilterLabels;
}) {
  const [space, setSpace] = useState(values.spaceCode);
  const groups = sections.filter((group) => !space || group.code === space);
  return (
    <form method="get" role="search" aria-label={labels.label} className="flex flex-col gap-2" data-testid="kb-filters">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex min-w-0 flex-1 max-tablet:basis-full">
          <label htmlFor="kb-q" className="sr-only">
            {labels.q}
          </label>
          <SearchIcon className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id="kb-q" name="q" type="search" defaultValue={values.q} maxLength={200} autoComplete="off" placeholder={labels.placeholder ?? labels.q} className="ps-9" />
        </div>
        {labels.state && <Choice id="kb-state" name="state" label={labels.state} value={values.state ?? ''} options={states} />}
        <SubmitButton className="h-field max-tablet:ms-auto">{labels.apply}</SubmitButton>
        {filtered && <Link href="/agent/kb" aria-label={labels.reset} title={labels.reset} className="inline-flex size-control shrink-0 items-center justify-center rounded-control text-secondary-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-4" aria-hidden />
        </Link>}
      </div>
      <Checkbox id="kb-more" defaultChecked={!!(values.spaceCode || values.sectionId || values.type || values.locale || values.ownerId || values.verify || values.tagId || values.moduleId)}
        aria-controls="kb-extra" className="peer sr-only tablet:hidden" />
      <label htmlFor="kb-more" className="flex min-h-control cursor-pointer items-center gap-2 rounded-control bg-card-soft px-3 text-sm font-medium peer-checked:bg-selected peer-checked:text-selected-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring tablet:hidden peer-checked:[&>svg:last-child]:rotate-180">
        <ListFilter aria-hidden className="size-4" />{labels.label}<ChevronDown aria-hidden className="ms-auto size-4" />
      </label>
      <div id="kb-extra" className="hidden flex-wrap items-center gap-2 peer-checked:flex tablet:flex">
        <FilterPill id="kb-space" label={labels.space} active={space !== ''} className="min-w-0 max-w-full">
          <Select id="kb-space" name="space" value={space} onChange={(event) => setSpace(event.target.value)} className={cn(PILL_SELECT, 'min-w-0 max-w-full')}>
            <option value="">{labels.space}</option>
            {spaces.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </FilterPill>
        <FilterPill id="kb-section" label={labels.section} active={space === values.spaceCode && values.sectionId !== ''} className="min-w-0 max-w-full">
          <Select id="kb-section" key={space} name="section" defaultValue={space === values.spaceCode ? values.sectionId : ''} className={cn(PILL_SELECT, 'min-w-0 max-w-full')}>
            <option value="">{labels.section}</option>
            {groups.map((group) => (
              <optgroup key={group.code} label={group.label}>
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
        {labels.module && modules.length > 0 && <Choice id="kb-module" name="module" label={labels.module} value={values.moduleId ?? ''} options={modules} />}
        {labels.tag && tags.length > 0 && <Choice id="kb-tag" name="tag" label={labels.tag} value={values.tagId ?? ''} options={tags} />}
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
