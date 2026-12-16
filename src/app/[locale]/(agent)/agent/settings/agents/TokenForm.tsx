'use client';

import { useActionState, useEffect, useRef } from 'react';
import { revealError } from '@/ui/components/FormError';
import { Alert } from '@/ui/components/alert';

import { FormField } from '@/ui/components/form-field';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { issueTokenAction, type TokenFormState, type TokenFormValues, updateTokenAction } from './actions';
import { IssuedToken, type IssuedTokenLabels } from './IssuedToken';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';

// Форма токена AI-сотрудника (экран 8.12): имя (только при выпуске), инструменты группами "Чтение" и "Запись",
// разрешённые адреса, срок и суточный предел. После выпуска форма сменяется значением токена, которое портал
// показывает один раз. Тексты приходят свойствами.

export type ToolOption = { value: string; label: string };
export type TokenFormLabels = {
  name: string;
  nameHint: string;
  readTools: string;
  writeTools: string;
  toolsHint: string;
  allowedIps: string;
  allowedIpsHint: string;
  expiresAt: string;
  expiresAtHint: string;
  dailyLimit: string;
  dailyLimitHint: string;
  submit: string;
  reauth: string;
  /** Отметка подтверждения каталога кода вместе с инструментами обращений (план MR3, задача О). */
  confirmMixed: string;
  issued: IssuedTokenLabels;
};

const START: TokenFormState = {};

function ToolGroup({ legend, hint, id, options, checked }: { legend: string; hint: string; id: string; options: ToolOption[]; checked: string[] }) {
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-hint`}>
      <legend className="text-sm font-medium">{legend}</legend>
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        {hint}
      </p>
      <div className="grid gap-x-6 gap-y-1 tablet:grid-cols-2">
        {options.map((option) => (
          <label key={option.value} className="flex min-h-control items-start gap-3 py-1 text-sm">
            <Checkbox name="tools" value={option.value} defaultChecked={checked.includes(option.value)} className="mt-0.5" />
            <span className="flex min-w-0 flex-col">
              <code className="wrap-anywhere font-mono text-sm">{option.value}</code>
              <span className="text-muted-foreground">{option.label}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function TokenForm({
  tokenId,
  defaults,
  readTools,
  writeTools,
  labels,
  reauthHref,
  tokenHref,
}: {
  /** Пусто: выпуск нового токена. */
  tokenId?: string;
  defaults: TokenFormValues;
  readTools: ToolOption[];
  writeTools: ToolOption[];
  labels: TokenFormLabels;
  /** Вход заново с возвратом на эту страницу: для ошибки "вход не свежий". */
  reauthHref: string;
  /** Адрес раздела без идентификатора: к нему добавляется идентификатор выпущенного токена. */
  tokenHref: string;
}) {
  const [state, action, pending] = useActionState(tokenId ? updateTokenAction : issueTokenAction, START);
  // Ошибка получает фокус и прокручивается в экран (HDA1, часть Е, находка У11): на телефоне она была выше видимой части.
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) revealError(errorRef.current);
  }, [state]);
  if (state.issued) return <IssuedToken value={state.issued.value} href={`${tokenHref}/${state.issued.tokenId}`} labels={labels.issued} />;
  const values = state.values ?? defaults;
  return (
    <form action={action} className="flex flex-col gap-5">
      {tokenId && <input type="hidden" name="tokenId" value={tokenId} />}
      {state.error && (
        <div ref={errorRef} tabIndex={-1} data-testid="token-form-error" className="rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Alert tone={state.confirm ? 'info' : 'danger'}>
          {state.error}
          {state.reauth && (
            <>
              {' '}
              <a href={reauthHref} className="font-semibold underline">
                {labels.reauth}
              </a>
            </>
          )}
          {state.confirm && (
            <label className="mt-2 flex min-h-control items-start gap-3 text-sm">
              <Checkbox name="confirmMixed" required className="mt-0.5" />
              <span>{labels.confirmMixed}</span>
            </label>
          )}
        </Alert>
        </div>
      )}
      {!tokenId && <FormField name="name" label={labels.name} hint={labels.nameHint} defaultValue={values.name} maxLength={80} autoComplete="off" required />}
      <ToolGroup legend={labels.readTools} hint={labels.toolsHint} id={`tools-read-${tokenId ?? 'new'}`} options={readTools} checked={values.tools} />
      <ToolGroup legend={labels.writeTools} hint={labels.toolsHint} id={`tools-write-${tokenId ?? 'new'}`} options={writeTools} checked={values.tools} />
      <div className="flex flex-col gap-1">
        <Label htmlFor={`field-allowedIps-${tokenId ?? 'new'}`}>{labels.allowedIps}</Label>
        <Textarea
          id={`field-allowedIps-${tokenId ?? 'new'}`}
          name="allowedIps"
          defaultValue={values.allowedIps}
          aria-describedby={`field-allowedIps-${tokenId ?? 'new'}-hint`}
          className="min-h-20 font-mono"
          spellCheck={false}
          autoComplete="off"
          maxLength={4000}
          required
        />
        <p id={`field-allowedIps-${tokenId ?? 'new'}-hint`} className="text-sm text-muted-foreground">
          {labels.allowedIpsHint}
        </p>
      </div>
      <div className="grid gap-4 tablet:grid-cols-2">
        <FormField name="expiresAt" type="date" label={labels.expiresAt} hint={labels.expiresAtHint} defaultValue={values.expiresAt} required />
        <FormField name="dailyLimit" type="number" inputMode="numeric" min={1} max={10000} step={1} label={labels.dailyLimit} hint={labels.dailyLimitHint} defaultValue={values.dailyLimit} required />
      </div>
      <SubmitButton disabled={pending} className="self-start">
        {labels.submit}
      </SubmitButton>
    </form>
  );
}
