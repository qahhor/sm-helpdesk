'use client';

import { useActionState, useState } from 'react';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { CopyButton } from '@/ui/components/copy-button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { FormField } from '@/ui/components/form-field';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { rotateContextSecretAction, saveWidgetAction, type WidgetFormState, type WidgetFormValues } from './actions';
import { SubmitButton } from '@/ui/components/SubmitButton';

export type WidgetFormLabels = {
  ui: Record<string, string>;
  mode: string;
  modeHint: string;
  modes: { none: string; jwks: string; secret: string };
  contextIssuer: string;
  contextIssuerHint: string;
  jwksUrl: string;
  jwksUrlHint: string;
  embedOrigins: string;
  embedOriginsHint: string;
  save: string;
  saved: string;
  secret: string;
  secretSet: string;
  secretMissing: string;
  secretShownTitle: string;
  secretShownText: string;
  rotate: string;
  rotateHint: string;
  rotateTitle: string;
  rotateText: string;
  rotateConfirm: string;
  rotateCancel: string;
  rotateClose: string;
  copy: string;
  copied: string;
  reauth: string;
};

const START: WidgetFormState = {};

/** Новый секрет: показывается один раз, с кнопкой копирования. */
function SecretShown({ secret, labels }: { secret: string; labels: WidgetFormLabels }) {
  return (
    <Alert tone="success">
      <p className="font-semibold">{labels.secretShownTitle}</p>
      <p>{labels.secretShownText}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="wrap-anywhere rounded-control bg-card-soft px-2 py-1" data-testid="context-secret">
          {secret}
        </code>
        <CopyButton text={secret} label={labels.copy} copiedLabel={labels.copied} />
      </div>
    </Alert>
  );
}

/**
 * Настройки виджета сервера (план M6, задача 1): режим подписи токена контекста, издатель, адрес ключей и адреса
 * встраивания. Общий секрет создаёт портал и показывает один раз, после сохранения или по кнопке "Создать новый секрет".
 */
export function WidgetForm({
  code,
  defaults,
  hasSecret,
  labels,
  reauthHref,
}: {
  code: string;
  defaults: WidgetFormValues;
  hasSecret: boolean;
  labels: WidgetFormLabels;
  reauthHref: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [selectedMode, setMode] = useState(defaults.mode);
  const [secretSet, setSecretSet] = useState(hasSecret);
  const [state, action, pending] = useActionState(async (_: WidgetFormState, data: FormData) => {
    // В запросе нет предыдущего одноразового секрета.
    const result = data.has('rotate') ? await rotateContextSecretAction(START, data) : await saveWidgetAction(START, data);
    if (result.secret) setSecretSet(true);
    return result;
  }, START);
  const { secret, error, reauth } = state;
  const values = state.values ?? defaults;
  return (
    <div className="flex flex-col gap-4">
      {(error || state.saved || secret) && (
        <FocusNotice trigger={state} className="scroll-mt-header flex min-w-0 flex-col gap-2">
          {error && (
            <Alert tone="danger">
              {error}
              {reauth && (
                <>
                  {' '}
                  <a href={reauthHref} className="font-semibold underline">
                    {labels.reauth}
                  </a>
                </>
              )}
            </Alert>
          )}
          {state.saved && !error && <Alert tone="success">{labels.saved}</Alert>}
          {secret && <SecretShown secret={secret} labels={labels} />}
        </FocusNotice>
      )}
      <form action={action} onReset={event => event.preventDefault()} className="flex flex-col gap-4" aria-label={labels.save}>
        <input type="hidden" name="code" value={code} />
        <fieldset className="flex flex-col gap-2" aria-describedby="widget-mode-hint">
          <legend className="text-sm font-medium">{labels.mode}</legend>
          {(['', 'jwks', 'secret'] as const).map((mode) => (
            <label key={mode || 'none'} className="flex min-h-control cursor-pointer items-center gap-3 rounded-control border border-border p-2 text-sm hover:bg-accent has-checked:border-primary has-checked:bg-selected has-checked:text-selected-foreground">
              <input type="radio" name="mode" value={mode} checked={selectedMode === mode} onChange={() => setMode(mode)} className="size-5 shrink-0 accent-primary" />
              {labels.modes[mode || 'none']}
            </label>
          ))}
          <p id="widget-mode-hint" className="text-sm text-muted-foreground">
            {labels.modeHint}
          </p>
        </fieldset>
        <FormField
          name="contextIssuer"
          label={labels.contextIssuer}
          hint={labels.contextIssuerHint}
          defaultValue={values.contextIssuer}
          type="url"
          maxLength={500}
          spellCheck={false}
        />
        <div hidden={selectedMode !== 'jwks'}>
          <FormField name="jwksUrl" label={labels.jwksUrl} hint={labels.jwksUrlHint} defaultValue={values.jwksUrl}
            type="url" disabled={selectedMode !== 'jwks'} required={selectedMode === 'jwks'} maxLength={500} spellCheck={false} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="field-embedOrigins">{labels.embedOrigins}</Label>
          <Textarea
            id="field-embedOrigins"
            name="embedOrigins"
            rows={3}
            className="min-h-0"
            defaultValue={values.embedOrigins}
            spellCheck={false}
            maxLength={2000}
            aria-describedby="field-embedOrigins-hint"
          />
          <p id="field-embedOrigins-hint" className="text-sm text-muted-foreground">
            {labels.embedOriginsHint}
          </p>
        </div>
        <SubmitButton disabled={pending} className="h-auto min-h-control max-w-full self-start whitespace-normal py-2">
          {labels.save}
        </SubmitButton>
      </form>
      <div className="flex flex-col items-start gap-2 border-t border-border pt-4">
        <p className="text-sm">
          <span className="font-medium">{labels.secret}:</span> {secretSet ? labels.secretSet : labels.secretMissing}
        </p>
        {secretSet && (
          // Смена секрета только через подтверждение с последствием (аудит 06.12.2026, Н1), как у вебхуков.
          <div className="flex flex-col items-start gap-1">
            <Dialog open={confirming} onOpenChange={setConfirming}>
              <DialogTrigger asChild>
                <Button variant="secondary" className="h-auto min-h-control max-w-full whitespace-normal py-2" disabled={pending}>
                  {labels.rotate}
                </Button>
              </DialogTrigger>
              <DialogContent closeLabel={labels.rotateClose}>
                <DialogTitle>{labels.rotateTitle}</DialogTitle>
                <DialogDescription>{labels.rotateText}</DialogDescription>
                <form
                  action={(formData) => {
                    setConfirming(false);
                    action(formData);
                  }}
                  className="flex flex-wrap justify-end gap-2"
                >
                  <input type="hidden" name="code" value={code} />
                  <input type="hidden" name="rotate" value="1" />
                  <DialogClose asChild>
                    <Button variant="secondary">{labels.rotateCancel}</Button>
                  </DialogClose>
                  <SubmitButton variant="danger" disabled={pending}>
                    {labels.rotateConfirm}
                  </SubmitButton>
                </form>
              </DialogContent>
            </Dialog>
            <p className="text-sm text-muted-foreground">{labels.rotateHint}</p>
          </div>
        )}
      </div>
    </div>
  );
}
