'use client';

import { useActionState, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { saveTemplateAction, type TemplateField, type TemplateFormState } from './actions';
import { type TemplateValues, templateUnsaved, templateValuesOf } from './template-values';

// Поля формы шаблона ответа (FR-AG-06; план HDR1, части А и Б). Ошибка сохранения не стирает введённое: действие
// возвращает значения, форма открывается с ними заново, поле с ошибкой отмечено и ссылается на её текст.
// Закрытие вкладки с несохранённой правкой спрашивает браузер (HDK1 часть Е), как в шаблоне статьи agent/kb/templates.

export type TemplateFormLabels = {
  shortcut: string;
  shortcutHint: string;
  name: string;
  body: Record<'ru' | 'uz' | 'en', string>;
  module: string;
  anyModule: string;
  enabled: string;
  submit: string;
  reauth: string;
};

export type TemplateModuleOption = { moduleId: string; label: string };

const BODY = { ru: 'bodyRu', uz: 'bodyUz', en: 'bodyEn' } as const;

export function TemplateFields({
  id,
  templateId,
  defaults,
  modules,
  labels,
  reauthHref,
}: {
  id: string;
  templateId: string | null;
  defaults: TemplateValues;
  modules: TemplateModuleOption[];
  labels: TemplateFormLabels;
  reauthHref: string;
}) {
  const [state, action] = useActionState<TemplateFormState, FormData>(saveTemplateAction, {});
  const values = state.values ?? defaults;
  // Поля как сейчас в форме: правка сверяется с сохранённым шаблоном, после ошибки введённое остаётся несохранённым.
  const [current, setCurrent] = useState<TemplateValues | null>(null);
  useUnsavedGuard(templateUnsaved(current, defaults));
  const errorId = `tpl-${id}-error`;
  const invalid = (field: TemplateField) => (state.fields?.includes(field) ? { 'aria-invalid': true as const, 'aria-describedby': errorId } : {});
  return (
    // Ключ по ответу сервера: после ошибки поля показывают введённые значения.
    <form
      key={JSON.stringify(state.values ?? null)}
      action={action}
      onChange={(event) => setCurrent(templateValuesOf(new FormData(event.currentTarget)))}
      className="flex flex-col gap-3"
    >
      {templateId && <input type="hidden" name="templateId" value={templateId} />}
      {state.error && (
        <Alert tone="danger">
          <span id={errorId}>{state.error}</span>
          {state.reauth && (
            <>
              {' '}
              <a href={reauthHref} className="font-semibold underline">
                {labels.reauth}
              </a>
            </>
          )}
        </Alert>
      )}
      <div className="grid gap-3 tablet:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`tpl-${id}-shortcut`}>{labels.shortcut}</Label>
          <Input
            id={`tpl-${id}-shortcut`}
            name="shortcut"
            required
            maxLength={40}
            defaultValue={values.shortcut}
            {...invalid('shortcut')}
            aria-describedby={state.fields?.includes('shortcut') ? `${errorId} tpl-${id}-hint` : `tpl-${id}-hint`}
          />
          <p id={`tpl-${id}-hint`} className="text-xs text-muted-foreground">
            {labels.shortcutHint}
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`tpl-${id}-title`}>{labels.name}</Label>
          <Input id={`tpl-${id}-title`} name="title" required maxLength={120} defaultValue={values.title} {...invalid('title')} />
        </div>
      </div>
      {(['ru', 'uz', 'en'] as const).map((locale) => (
        <div key={locale} className="flex flex-col gap-1">
          <Label htmlFor={`tpl-${id}-${locale}`}>{labels.body[locale]}</Label>
          <Textarea
            id={`tpl-${id}-${locale}`}
            name={BODY[locale]}
            required={locale === 'ru'}
            maxLength={10000}
            defaultValue={values[BODY[locale]]}
            {...(locale === 'ru' ? invalid('bodyRu') : {})}
          />
        </div>
      ))}
      <div className="flex flex-col gap-1">
        <Label htmlFor={`tpl-${id}-module`}>{labels.module}</Label>
        <Select id={`tpl-${id}-module`} name="moduleId" defaultValue={values.moduleId}>
          <option value="">{labels.anyModule}</option>
          {modules.map((m) => (
            <option key={m.moduleId} value={m.moduleId}>
              {m.label}
            </option>
          ))}
        </Select>
      </div>
      <label className="inline-flex min-h-control items-center gap-3 text-sm">
        <input type="checkbox" name="isEnabled" defaultChecked={values.isEnabled} className="size-5 accent-primary" />
        {labels.enabled}
      </label>
      <SubmitButton className="self-end">{labels.submit}</SubmitButton>
    </form>
  );
}
