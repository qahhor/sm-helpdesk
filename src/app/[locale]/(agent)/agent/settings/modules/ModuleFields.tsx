'use client';

import { useActionState, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { FormField } from '@/ui/components/form-field';
import { Label } from '@/ui/components/label';
import { SaveBar } from '@/ui/components/SaveBar';
import type { SaveBarLabels } from '@/ui/components/SaveBarState';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { type ModuleField, type ModuleFormState, type ModuleValues, saveModuleAction } from './actions';
import type { Filters } from './directory';

type Labels = Record<'code' | 'codeHint' | 'codeFixed' | 'ru' | 'uz' | 'en' | 'nameHint' | 'parent' | 'noParent' | 'screens' | 'submit' | 'back' | 'reauth', string> & { errors: Record<ModuleField, string> };

export function ModuleFields({ moduleId, defaults, parents, filters, backHref, reauthHref, bar, labels }: {
  moduleId: string | null;
  defaults: ModuleValues;
  parents: { value: string; label: string }[];
  filters: Filters;
  backHref: string;
  reauthHref: string;
  bar: SaveBarLabels;
  labels: Labels;
}) {
  const [state, action] = useActionState<ModuleFormState, FormData>(saveModuleAction, {});
  const [edited, setEdited] = useState(false);
  useUnsavedGuard(edited);
  const values = state.values ?? defaults;
  // Занятый код говорит о себе сообщением над формой, остальные ошибки подсказкой у поля.
  const errorOf = (field: ModuleField) => (state.fields?.includes(field) ? labels.errors[field] : undefined);
  return (
    // Ключ по ответу сервера: после отказа поля открываются с введённым, "Отменить" возвращает к нему же.
    <form key={JSON.stringify(state.values ?? null)} action={action} data-module-form="" className="flex min-w-0 flex-col gap-3"
      onChange={() => setEdited(true)} onReset={() => setEdited(false)}>
      {moduleId && <input type="hidden" name="moduleId" value={moduleId} />}
      <input type="hidden" name="view" value={filters.view} />
      <input type="hidden" name="find" value={filters.find} />
      {state.error && (
        <FocusNotice trigger={state}>
          <Alert tone="danger">
            {state.error}
            {state.reauth && <a href={reauthHref} className="ms-2 font-semibold underline">{labels.reauth}</a>}
          </Alert>
        </FocusNotice>
      )}
      <Card className="flex min-w-0 flex-col gap-4 p-3 tablet:p-4">
        {moduleId ? (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">{labels.code}</span>
            <code className="wrap-anywhere">{defaults.code}</code>
            <p className="text-sm text-secondary-foreground">{labels.codeFixed}</p>
          </div>
        ) : (
          <FormField name="code" label={labels.code} hint={labels.codeHint} error={errorOf('code')} required maxLength={100} defaultValue={values.code}
            autoComplete="off" autoCapitalize="none" spellCheck={false} />
        )}
        <FormField name="ru" label={labels.ru} error={errorOf('name')} required maxLength={200} defaultValue={values.ru} lang="ru" />
        <FormField name="uz" label={labels.uz} hint={labels.nameHint} maxLength={200} defaultValue={values.uz} lang="uz" />
        <FormField name="en" label={labels.en} maxLength={200} defaultValue={values.en} lang="en" />
        <div className="flex flex-col gap-1">
          <Label htmlFor="module-parent">{labels.parent}</Label>
          <Select id="module-parent" name="parentId" defaultValue={values.parentId} aria-invalid={errorOf('parentId') ? true : undefined} aria-describedby={errorOf('parentId') ? 'module-parent-error' : undefined}>
            <option value="">{labels.noParent}</option>
            {parents.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </Select>
          {errorOf('parentId') && <p id="module-parent-error" className="text-sm text-destructive-on-bg">{errorOf('parentId')}</p>}
        </div>
        {labels.screens && <p className="text-sm text-secondary-foreground">{labels.screens}</p>}
      </Card>
      <SaveBar labels={bar}>
        <Link href={backHref} className="inline-flex min-h-control items-center px-2 text-sm text-link hover:underline">{labels.back}</Link>
        <SubmitButton>{labels.submit}</SubmitButton>
      </SaveBar>
    </form>
  );
}
