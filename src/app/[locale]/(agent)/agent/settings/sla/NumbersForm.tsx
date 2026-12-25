'use client';

import { useActionState } from 'react';
import { Card, CardContent } from '@/ui/components/card';
import { CheckField, FormField } from '@/ui/components/form-field';
import type { SaveBarLabels } from '@/ui/components/SaveBarState';
import { SettingsForm, type SettingsOutcome } from '@/ui/components/SettingsForm';
import { SectionTitle } from '@/ui/components/typography';
import type { NumbersFormState } from './actions';

// Вкладки "Линии и каналы" и "Напоминания и автозакрытие" (план HDR2, 1.1 и 1.2): блоки числовых сроков с одной
// кнопкой "Сохранить" по образцу "Форма настроек". Отказ называет поле и не стирает введённое.

export type NumberField = { name: string; label: string; hint: string; min: number; max: number; value: string; optional?: boolean; error: string };
export type NumberSection = { id: string; title: string; text: string; check?: { name: string; label: string; checked: boolean }; fields: NumberField[] };

export function NumbersForm({ action, sections, labels, bar, reauthHref }: {
  action: (previous: NumbersFormState, form: FormData) => Promise<NumbersFormState>;
  sections: NumberSection[];
  labels: { form: string; save: string; saved: string; reauth: string };
  bar: SaveBarLabels;
  reauthHref: string;
}) {
  const [state, submit] = useActionState<NumbersFormState, FormData>(action, {});
  const outcome: SettingsOutcome = state.error ? { tone: 'danger', text: state.error } : state.saved ? { tone: 'success', text: labels.saved } : null;
  const valueOf = (field: NumberField) => state.values?.[field.name] ?? field.value;
  return (
    // Ключ по ответу: после отказа поля берут введённое, после сохранения сохранённое.
    <SettingsForm key={state.saved ?? (state.values ? JSON.stringify(state) : 'start')} action={submit} outcome={outcome} saveLabel={labels.save} saveBar={bar} aria-label={labels.form}>
      {state.reauth && <a href={reauthHref} className="self-start text-sm font-semibold text-link underline">{labels.reauth}</a>}
      {sections.map((section) => (
        <section key={section.id} aria-labelledby={section.id} className="flex flex-col gap-3">
          <SectionTitle className="scroll-mt-20" id={section.id}>{section.title}</SectionTitle>
          <Card>
            <CardContent className="@container flex min-w-0 flex-col gap-3 pt-4">
              <p className="max-w-prose text-sm text-secondary-foreground">{section.text}</p>
              {section.check && <CheckField name={section.check.name} label={section.check.label} defaultChecked={state.values ? state.values[section.check.name] === 'on' : section.check.checked} />}
              {section.fields.length > 0 && <div className="grid min-w-0 items-start gap-3 @md:grid-cols-2 @4xl:grid-cols-4">
                {section.fields.map((field) => (
                  <FormField key={field.name} name={field.name} label={field.label} hint={field.hint} type="number" min={field.min} max={field.max} required={!field.optional}
                    inputClassName="max-w-32 tabular-nums" error={state.fields?.includes(field.name) ? field.error : undefined} defaultValue={valueOf(field)} />
                ))}
              </div>}
            </CardContent>
          </Card>
        </section>
      ))}
    </SettingsForm>
  );
}
