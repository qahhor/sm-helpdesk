'use client';

import { useActionState, useState } from 'react';
import { Alert } from '@/ui/components/alert';

import { FormField } from '@/ui/components/form-field';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { CopyButton } from '@/ui/components/copy-button';
import type { Filters } from './directory';
import { saveServerAction, type ServerFormState, type ServerFormValues } from './actions';
import { SubmitButton } from '@/ui/components/SubmitButton';

export type ServerFormLabels = {
  ui: Record<string, string>;
  code: string;
  codeHint: string;
  name: string;
  baseUrl: string;
  baseUrlHint: string;
  issuer: string;
  issuerHint: string;
  clientId: string;
  clientSecret: string;
  clientSecretHint: string;
  isDefault: string;
  roleMap: string;
  roleMapHint: string;
  endpoints: string;
  endpointsHint: string;
  authorization: string;
  token: string;
  userinfo: string;
  jwks: string;
  save: string;
  reauth: string;
};

const START: ServerFormState = {};

/**
 * Форма сервера Smartup: добавление (mode new) и изменение (mode edit, код не меняется).
 * Секрет вводится в поле вида "пароль" и на страницу не возвращается никогда: при изменении
 * пустое поле оставляет прежний секрет. После ошибки введённые значения остаются в полях, кроме секрета.
 */
export function ServerForm({ mode, defaults, labels, reauthHref, filters, callbackBase }: {
  mode: 'new' | 'edit';
  defaults: ServerFormValues;
  labels: ServerFormLabels;
  reauthHref: string;
  filters: Filters;
  callbackBase?: string;
}) {
  const [state, action, pending] = useActionState(saveServerAction, START);
  const [code, setCode] = useState(defaults.code);
  const [primary, setPrimary] = useState(defaults.isDefault === 'on');
  const values = state.values ?? defaults;
  const ui = labels.ui;
  const callback = callbackBase && /^[a-z0-9][a-z0-9-]{1,30}$/.test(code) ? callbackBase + code : '';
  const manual = !!(values.authorization || values.token || values.userinfo || values.jwks);
  return (
    <form action={action} data-server-form="" className="@container flex min-w-0 flex-col gap-4"
      onReset={event => {
        event.preventDefault();
        const secret = event.currentTarget.querySelector<HTMLInputElement>('[name=clientSecret]');
        if (secret) secret.value = '';
      }}>
      <input type="hidden" name="mode" value={mode} />
      <input type="hidden" name="find" value={filters.find} />
      <input type="hidden" name="view" value={filters.view} />
      {state.error && (
        <FocusNotice trigger={state} className="scroll-mt-header">
          <Alert tone="danger">
            {state.error}{' '}
            {state.reauth && <a href={reauthHref} className="font-semibold underline">{labels.reauth}</a>}
          </Alert>
        </FocusNotice>
      )}
      {mode === 'new' && <h2 className="text-base font-semibold">{ui.identity}</h2>}
      <div className="grid min-w-0 grid-cols-1 gap-4 @2xl:grid-cols-2">
        {mode === 'new' ? (
          <FormField name="code" label={labels.code} hint={labels.codeHint} value={code} onChange={e => setCode(e.target.value)}
            autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={31} minLength={2} placeholder="smartup-01"
            className="min-w-0" required />
        ) : <input type="hidden" name="code" value={values.code} />}
        <FormField name="name" label={labels.name} defaultValue={values.name} className={mode === 'new' ? 'min-w-0' : 'min-w-0 @2xl:col-span-2'} maxLength={120} required />
        <FormField name="baseUrl" label={labels.baseUrl} hint={labels.baseUrlHint} className="min-w-0" defaultValue={values.baseUrl}
          placeholder="https://smartup.example" type="url" maxLength={500} required />
        <FormField name="issuer" label={labels.issuer} hint={labels.issuerHint} className="min-w-0" defaultValue={values.issuer}
          placeholder="https://login.example" type="url" maxLength={500} required />
      </div>
      {callback && (
        <div className="flex min-w-0 flex-col gap-1 rounded-control bg-card-soft p-3 text-sm">
          <span className="font-medium">{ui.preview}</span>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 wrap-anywhere" data-callback="">{callback}</code>
            <CopyButton text={callback} label={ui.copyReturn} copiedLabel={ui.copied} />
          </div>
        </div>
      )}
      <fieldset className="min-w-0 border-t border-border pt-3">
        <legend className="pe-2 text-sm font-semibold">{ui.credentials}</legend>
        <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
          <FormField name="clientId" label={labels.clientId} className="min-w-0" defaultValue={values.clientId} autoComplete="off" spellCheck={false} maxLength={200} required />
          <FormField name="clientSecret" type="password" label={labels.clientSecret} hint={labels.clientSecretHint}
            className="min-w-0" autoComplete="new-password" maxLength={2000} required={mode === 'new'} />
        </div>
      </fieldset>
      <div className="flex min-w-0 flex-col gap-2">
        <label className="inline-flex min-h-control items-center gap-3 text-sm font-medium">
          <input type="checkbox" name="isDefault" checked={primary} onChange={e => setPrimary(e.target.checked)} className="size-5 shrink-0 accent-primary" />
          {labels.isDefault}
        </label>
        {primary !== (defaults.isDefault === 'on') && (
          <p className="rounded-control bg-label-orange-bg p-3 text-sm text-label-orange-fg">{primary ? ui.replaceDefault : ui.clearDefault}</p>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor="field-roleMap">{labels.roleMap}</Label>
        <Textarea id="field-roleMap" name="roleMap" rows={2} defaultValue={values.roleMap} spellCheck={false} maxLength={4000}
          aria-describedby="field-roleMap-hint" className="min-h-0" />
        <p id="field-roleMap-hint" className="text-sm text-muted-foreground">{labels.roleMapHint}</p>
      </div>
      <details open={manual || undefined} className="min-w-0 border-y border-border py-1">
        <summary className="min-h-control cursor-pointer py-3 text-sm font-semibold text-link">{labels.endpoints}</summary>
        <p className="mb-3 text-sm text-secondary-foreground">{labels.endpointsHint}</p>
        <div className="mb-3 grid grid-cols-1 gap-4 @2xl:grid-cols-2">
          {(['authorization', 'token', 'userinfo', 'jwks'] as const).map(name => (
            <FormField key={name} name={name} label={labels[name]} defaultValue={values[name]} className="min-w-0" type="url" maxLength={500} />
          ))}
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton disabled={pending}>{labels.save}</SubmitButton>
        <span className="min-w-0 flex-1 basis-48 text-sm text-secondary-foreground">{mode === 'new' ? ui.afterCreate : ui.afterEdit}</span>
      </div>
    </form>
  );
}
