'use client';

import { Braces, Check, Languages, MessageSquareText, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useActionState, useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { renderTemplate, SHORTCUT_PATTERN, TEMPLATE_VARIABLES, type TemplateValueMap, type TemplateVariable, wrongVariable } from '@/lib/templates';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { CopyButton } from '@/ui/components/copy-button';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { SectionTitle } from '@/ui/components/typography';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { saveTemplateAction, type TemplateField, type TemplateFormState } from './actions';
import { type Filters, LANGUAGES, type Language } from './directory';
import { type TemplateValues, templateUnsaved, templateValuesOf } from './template-values';

export type TemplateFormLabels = {
  shortcut: string; name: string; body: Record<Language, string>; module: string;
  anyModule: string; enabled: string; submit: string; reauth: string; on: string; off: string;
  ui: Record<'settings' | 'texts' | 'preview' | 'language' | 'fallback' | 'blank' | 'hint' | 'disabledHint'
    | 'draft' | 'revert' | 'back' | 'copyHint' | 'optional' | 'progress' | 'shortcutHelp' | 'call'
    | 'copyText' | 'copied' | 'sample' | 'codePlaceholder' | 'titlePlaceholder' | 'bodyPlaceholder' | 'invalidCode', string>;
  variables: { insert: string; into: string; hint: string; wrong: string; names: Record<TemplateVariable, string>; spare: Record<Language, string>; sample: TemplateValueMap };
};
export type TemplateModuleOption = { moduleId: string; label: string };
type Props = {
  id: string; templateId: string | null; defaults: TemplateValues; modules: TemplateModuleOption[];
  labels: TemplateFormLabels; reauthHref: string; filters: Filters; copying: boolean; backHref: string;
};
const BODY = { ru: 'bodyRu', uz: 'bodyUz', en: 'bodyEn' } as const;

export function TemplateFields(props: Props) {
  const [version, setVersion] = useState(0);
  return <Editor key={version} {...props} revert={() => setVersion(value => value + 1)} />;
}

function Editor({ id, templateId, defaults, modules, labels, reauthHref, filters, copying, backHref, revert }: Props & { revert: () => void }) {
  const [state, action, pending] = useActionState<TemplateFormState, FormData>(saveTemplateAction, {});
  const [current, setCurrent] = useState<TemplateValues | null>(null);
  const [language, setLanguage] = useState<Language>('ru');
  const values = state.values ?? defaults;
  const draft = current ?? values;
  const dirty = templateUnsaved(draft, defaults);
  useUnsavedGuard(dirty);
  const { ui } = labels;
  const errorId = 'tpl-' + id + '-error';
  const invalid = (field: TemplateField) => state.fields?.includes(field) && values[field] === draft[field];
  const code = draft.shortcut.trim().toLowerCase();
  const badCode = !!draft.shortcut && !SHORTCUT_PATTERN.test(code);
  const body = { ru: draft.bodyRu.trim(), uz: draft.bodyUz.trim(), en: draft.bodyEn.trim() };
  const { variables } = labels;
  const preview = renderTemplate({ body }, language, variables.sample);
  const hasVariables = LANGUAGES.some(lang => body[lang].includes('{{'));
  const wrong = { ru: wrongVariable(draft.bodyRu), uz: wrongVariable(draft.bodyUz), en: wrongVariable(draft.bodyEn) };
  // Переменная встаёт на место каретки текста, который правили последним. Имени нужен запасной текст: он сразу подсказан.
  const fields = useRef<Partial<Record<Language, HTMLTextAreaElement | null>>>({});
  const insert = (name: TemplateVariable) => {
    const el = fields.current[language];
    if (!el) return;
    el.setRangeText(name === 'client_name' ? `{{${name}|${variables.spare[language]}}}` : `{{${name}}}`, el.selectionStart, el.selectionEnd, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    // Фокус после закрытия меню, иначе он вернётся на кнопку.
    requestAnimationFrame(() => requestAnimationFrame(() => el.focus()));
  };
  const filled = LANGUAGES.filter(lang => body[lang]).length;

  return (
    <form action={action} key={JSON.stringify(state.values ?? null)} data-template-editor=""
      onReset={event => event.preventDefault()}
      onChange={event => setCurrent(templateValuesOf(new FormData(event.currentTarget)))}
      className="@container flex min-w-0 flex-col gap-3">
      {templateId && <input type="hidden" name="templateId" value={templateId} />}
      {Object.entries(filters).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      {state.error && <FocusNotice trigger={state}>
        <Alert tone="danger">
          <span id={errorId}>{state.error}</span>
          {state.reauth && <a className="ms-2 font-semibold underline" href={reauthHref}>{labels.reauth}</a>}
        </Alert>
      </FocusNotice>}
      {copying && <Alert tone="info">{ui.copyHint}</Alert>}
      <Card className="grid min-w-0 gap-3 p-3 tablet:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle className="inline-flex items-center gap-2"><SlidersHorizontal aria-hidden className="size-4 text-link" />{ui.settings}</SectionTitle>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex min-h-control-small cursor-pointer items-center gap-2 text-sm">
              <Checkbox name="isEnabled" defaultChecked={values.isEnabled} />{labels.enabled}
            </label>
            <StatusLabel tone={draft.isEnabled ? 'green' : 'gray'}>{draft.isEnabled ? labels.on : labels.off}</StatusLabel>
          </div>
        </div>
        <div className="grid min-w-0 items-start gap-3 @xl:grid-cols-2 @4xl:grid-cols-12">
          <div className="flex min-w-0 flex-col gap-1 @4xl:col-span-4">
            <Label htmlFor={`tpl-${id}-shortcut`} data-required="">{labels.shortcut}</Label>
            <div className="relative">
              <span aria-hidden className="absolute start-3 top-1/2 -translate-y-1/2 font-mono text-secondary-foreground">/</span>
              <Input id={`tpl-${id}-shortcut`} name="shortcut" required autoCapitalize="none" autoComplete="off" spellCheck={false}
                className="ps-7 font-mono" maxLength={40} defaultValue={values.shortcut} placeholder={ui.codePlaceholder}
                aria-invalid={badCode || invalid('shortcut') || undefined}
                aria-describedby={(invalid('shortcut') ? errorId + ' ' : '') + 'tpl-code-hint'} />
            </div>
            <p id="tpl-code-hint" className={cn('text-caption', badCode ? 'text-destructive-on-bg' : 'text-secondary-foreground')}>
              {badCode ? ui.invalidCode : ui.shortcutHelp}
            </p>
          </div>
          <div className="flex min-w-0 flex-col gap-1 @4xl:col-span-4">
            <Label htmlFor={`tpl-${id}-title`}>{labels.name}</Label>
            <Input id={`tpl-${id}-title`} name="title" required maxLength={120} defaultValue={values.title}
              placeholder={ui.titlePlaceholder} aria-invalid={invalid('title') || undefined} aria-describedby={invalid('title') ? errorId : undefined} />
          </div>
          <div className="flex min-w-0 flex-col gap-1 @xl:col-span-2 @4xl:col-span-4">
            <Label htmlFor={`tpl-${id}-module`}>{labels.module}</Label>
            <Select id={`tpl-${id}-module`} name="moduleId" defaultValue={values.moduleId}>
              <option value="">{labels.anyModule}</option>
              {modules.map(m => <option key={m.moduleId} value={m.moduleId}>{m.label}</option>)}
            </Select>
          </div>
        </div>
      </Card>
      <div className="grid min-w-0 items-start gap-3 @4xl:grid-cols-3">
        <Card className="grid min-w-0 gap-3 p-3 tablet:p-4 @4xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle className="inline-flex items-center gap-2"><Languages aria-hidden className="size-4 text-link" />{ui.texts}</SectionTitle>
            <span className="text-caption text-secondary-foreground">{ui.progress} <strong className="text-foreground tabular-nums">{filled} / 3</strong></span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="secondary" size="small"><Braces aria-hidden className="size-4" />{variables.insert}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {TEMPLATE_VARIABLES.map(name => <DropdownMenuItem key={name} data-variable={name} onSelect={() => insert(name)}>{variables.names[name]}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
            <span className="text-caption text-secondary-foreground">{variables.into} {labels.body[language]}</span>
            <p id="tpl-variables-hint" className="w-full text-caption text-secondary-foreground">{variables.hint}</p>
          </div>
          <div className="grid min-w-0 gap-3 @2xl:grid-cols-2">
            {LANGUAGES.map(lang => (
              <div key={lang} className={cn('flex min-w-0 flex-col gap-1', lang === 'ru' && 'col-span-full')}>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <Label htmlFor={`tpl-${id}-${lang}`} data-required={lang === 'ru' ? '' : undefined}>{labels.body[lang]}</Label>
                  <span className="text-caption text-secondary-foreground tabular-nums">{draft[BODY[lang]].length} / 10 000</span>
                </div>
                <Textarea lang={lang} id={`tpl-${id}-${lang}`} name={BODY[lang]} required={lang === 'ru'} maxLength={10000}
                  className={cn('max-h-72 min-w-0 resize-y text-sm', lang === 'ru' ? 'min-h-32' : 'min-h-24')}
                  ref={el => { fields.current[lang] = el; }}
                  onFocus={() => setLanguage(lang)} defaultValue={values[BODY[lang]]}
                  placeholder={lang === 'ru' ? ui.bodyPlaceholder : ui.optional}
                  aria-invalid={!!wrong[lang] || invalid(BODY[lang]) || undefined}
                  aria-describedby={wrong[lang] ? `tpl-${id}-${lang}-wrong` : invalid(BODY[lang]) ? errorId : undefined} />
                {wrong[lang] && <p id={`tpl-${id}-${lang}-wrong`} className="text-caption text-destructive-on-bg wrap-anywhere">{variables.wrong} <code>{wrong[lang]}</code></p>}
              </div>
            ))}
          </div>
        </Card>
        <Card className="grid min-w-0 gap-3 p-3 tablet:p-4 @4xl:sticky @4xl:top-20">
          <SectionTitle className="inline-flex items-center gap-2"><MessageSquareText aria-hidden className="size-4 text-link" />{ui.preview}</SectionTitle>
          <fieldset className="min-w-0">
            <legend className="mb-1 text-caption text-secondary-foreground">{ui.language}</legend>
            <div className="grid grid-cols-3 gap-1 rounded-control bg-card-soft p-1">
              {LANGUAGES.map(lang => (
                <Button type="button" key={lang} size="small" variant={language === lang ? 'primary' : 'ghost'} data-preview-lang={lang}
                  aria-pressed={language === lang} className="gap-1 px-1"
                  onClick={() => setLanguage(lang)}>
                  {lang.toUpperCase()}{body[lang] && <Check aria-hidden className="size-3" />}
                </Button>
              ))}
            </div>
          </fieldset>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="text-caption text-secondary-foreground">{ui.call}</span>
            <code className="max-w-full rounded-control bg-selected px-2 py-1 text-sm font-semibold wrap-anywhere text-selected-foreground">/{code || '…'}</code>
          </div>
          {preview.fallback && body.ru && <p data-fallback="" role="status" className="rounded-control bg-label-orange-bg p-2 text-sm text-label-orange-fg">{ui.fallback}</p>}
          <div className="min-w-0 rounded-card border border-border bg-card-soft p-3">
            <div lang={preview.text ? preview.fallback ? 'ru' : language : undefined} data-template-preview=""
              className="max-h-56 min-h-12 overflow-y-auto text-sm whitespace-pre-wrap wrap-anywhere">
              {preview.text || <span className="text-secondary-foreground">{ui.blank}</span>}
            </div>
            {preview.text && <div className="flex flex-wrap items-center justify-end">
              <CopyButton key={language} text={preview.text} label={ui.copyText} copiedLabel={ui.copied} />
            </div>}
          </div>
          {hasVariables && <p className="text-caption text-secondary-foreground">{ui.sample}</p>}
          <p className="text-sm text-secondary-foreground">{draft.isEnabled ? ui.hint : ui.disabledHint}</p>
        </Card>
      </div>
      <Card className="flex flex-wrap items-center gap-2 p-3">
        <SubmitButton className="h-auto min-h-control max-w-full whitespace-normal" disabled={pending}>{labels.submit}</SubmitButton>
        {dirty ? <>
          <Button variant="ghost" className="h-auto min-h-control max-w-full whitespace-normal" disabled={pending} onClick={revert}>
            <RotateCcw className="size-4" aria-hidden />{ui.revert}
          </Button>
          <span className="text-caption text-secondary-foreground">{ui.draft}</span>
        </> : <Link className="inline-flex min-h-control items-center px-2 text-sm text-link hover:underline" href={backHref}>{ui.back}</Link>}
      </Card>
    </form>
  );
}
