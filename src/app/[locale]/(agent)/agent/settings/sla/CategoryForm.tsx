'use client';

import { useActionState, useRef } from 'react';
import { Alert } from '@/ui/components/alert';
import { CardContent } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { type CategoryFormState, type CategoryValues, saveSlaCategoryAction, type TargetValues } from './actions';
import { PRIORITIES } from './editor';
import { useFocusInvalid } from './focus-invalid';
import { HoursMinutes } from './HoursMinutes';

// Сроки одной категории клиента (решение 0424; план HDR2, 1.1): пустой приоритет значит общий срок, он показан серым.
// Отказ называет приоритет и не стирает введённое.

export type CategoryLabels = Record<'title' | 'count' | 'firstResponse' | 'hours' | 'minutes' | 'hoursOf' | 'minutesOf' | 'resolution' | 'resolutionOf' | 'unitOf' | 'unitMinutes' | 'unitDays' | 'own' | 'inherits' | 'save' | 'saved' | 'reauth', string>;

export function CategoryForm({ category, own, defaults, base, labels, reauthHref }: {
  category: string;
  /** Сколько приоритетов со своим сроком. */
  own: number;
  defaults: CategoryValues;
  /** Общие сроки для подсказки серым. */
  base: CategoryValues;
  labels: CategoryLabels;
  reauthHref: string;
}) {
  const [state, action] = useActionState<CategoryFormState, FormData>(saveSlaCategoryAction, {});
  const form = useRef<HTMLFormElement>(null);
  useFocusInvalid(form, state);
  const values = state.values ?? defaults;
  const isOwn = (value: TargetValues) => value.resolution !== '' || value.hours !== '' || value.minutes !== '';
  return (
    <details data-sla-category={category} className="@container min-w-0 rounded-card bg-card shadow-hairline">
      <summary className="cursor-pointer rounded-card p-4 font-semibold hover:bg-card-soft focus-ring">
        <span id={`sla-category-${category}`}>{labels.title}</span>
        <span className="ms-3 inline-block text-caption font-medium text-secondary-foreground">{labels.count} {own} / 4</span>
      </summary>
      <CardContent className="pt-4">
        <form ref={form} key={JSON.stringify(state.values ?? defaults)} action={action} className="flex flex-col gap-3" aria-labelledby={`sla-category-${category}`}>
          <input type="hidden" name="category" value={category} />
          {(state.error || state.saved) && (
            <FocusNotice trigger={state}>
              <Alert tone={state.error ? 'danger' : 'success'}>
                {state.error ?? labels.saved}
                {state.reauth && <a href={reauthHref} className="ms-2 font-semibold underline">{labels.reauth}</a>}
              </Alert>
            </FocusNotice>
          )}
          <div className="grid min-w-0 gap-3 @5xl:grid-cols-2">
            {PRIORITIES.map((priority) => {
              const value = values[priority];
              const name = priority.toUpperCase();
              const id = `sla-${category}-${priority}`;
              return (
                <fieldset key={priority} className="flex min-w-0 flex-col gap-2 rounded-card border border-border p-3">
                  <legend className="px-1"><PriorityBadge priority={priority} /></legend>
                  <span className="text-sm font-medium">{labels.firstResponse}</span>
                  <HoursMinutes
                    id={{ hours: `${id}-hours`, minutes: `${id}-minutes` }}
                    name={priority}
                    hours={value.hours}
                    minutes={value.minutes}
                    placeholders={base[priority]}
                    error={state.fieldErrors?.[priority]}
                    labels={{ hours: labels.hours, minutes: labels.minutes, hoursOf: labels.hoursOf.replace('{priority}', name), minutesOf: labels.minutesOf.replace('{priority}', name) }}
                  />
                  <Label htmlFor={`${id}-resolution`}>{labels.resolution}</Label>
                  <div className="flex flex-wrap gap-2">
                    <Input id={`${id}-resolution`} name={`${priority}.resolution`} type="number" min={1} className="w-28" defaultValue={value.resolution} placeholder={base[priority].resolution}
                      aria-label={labels.resolutionOf.replace('{priority}', name)} />
                    <Select name={`${priority}.kind`} defaultValue={value.kind} aria-label={labels.unitOf.replace('{priority}', name)} className="w-auto shrink-0">
                      <option value="minutes">{labels.unitMinutes}</option>
                      <option value="days">{labels.unitDays}</option>
                    </Select>
                  </div>
                  <StatusLabel className="h-auto max-w-full self-start whitespace-normal" tone={isOwn(value) ? 'blue' : 'gray'}>{isOwn(value) ? labels.own : labels.inherits}</StatusLabel>
                </fieldset>
              );
            })}
          </div>
          <SubmitButton className="h-auto min-h-control max-w-full self-start whitespace-normal" variant="secondary">{labels.save}</SubmitButton>
        </form>
      </CardContent>
    </details>
  );
}
