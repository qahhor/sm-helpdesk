'use client';

import { useActionState, useState } from 'react';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { pushState } from './directory';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { CopyButton } from '@/ui/components/copy-button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { FormField } from '@/ui/components/form-field';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { type PushFormState, rotatePushSecretAction, savePushAction } from './actions';

export type PushFormLabels = {
  ui: Record<string, string>;
  pushUrl: string;
  pushUrlHint: string;
  save: string;
  saved: string;
  secret: string;
  secretSet: string;
  secretMissing: string;
  secretShownTitle: string;
  secretShownText: string;
  create: string;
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

const START: PushFormState = {};

/**
 * Push в приложении Smartup через сервер Smartup (план MOB1, решение 0410): адрес событий и секрет подписи. Секрет
 * создаёт портал и показывает один раз; замена прежнего секрета только через подтверждение.
 */
export function PushForm({ code, pushUrl, hasSecret, labels, reauthHref }: { code: string; pushUrl: string; hasSecret: boolean; labels: PushFormLabels; reauthHref: string }) {
  const [confirming, setConfirming] = useState(false);
  const [savedUrl, setSavedUrl] = useState(pushUrl);
  const [secretSet, setSecretSet] = useState(hasSecret);
  const [state, action, pending] = useActionState(async (_: PushFormState, data: FormData) => {
    // В запросе нет предыдущего одноразового секрета.
    const result = data.has('rotate') ? await rotatePushSecretAction(START, data) : await savePushAction(START, data);
    if (result.secret) setSecretSet(true);
    if (result.saved) setSavedUrl(result.pushUrl ?? '');
    return result;
  }, START);
  const { secret, error, reauth } = state;
  const status = pushState(savedUrl, secretSet);
  const secretForm = <><input type="hidden" name="code" value={code} /><input type="hidden" name="rotate" value="1" /></>;
  return (
    <div className="flex flex-col gap-4">
      <div data-push-status="" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{labels.ui.events}</span>
        <StatusLabel tone={status === 'off' ? 'gray' : status === 'missing' ? 'orange' : 'teal'} className="whitespace-normal">{labels.ui[status]}</StatusLabel>
      </div>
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
          {secret && (
            <Alert tone="success">
              <p className="font-semibold">{labels.secretShownTitle}</p>
              <p>{labels.secretShownText}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="wrap-anywhere rounded-control bg-card-soft px-2 py-1" data-testid="push-secret">
                  {secret}
                </code>
                <CopyButton text={secret} label={labels.copy} copiedLabel={labels.copied} />
              </div>
            </Alert>
          )}
        </FocusNotice>
      )}
      <form action={action} onReset={event => event.preventDefault()} className="flex flex-col gap-4" aria-label={labels.save}>
        <input type="hidden" name="code" value={code} />
        <FormField name="pushUrl" label={labels.pushUrl} hint={labels.pushUrlHint} defaultValue={state.pushUrl ?? pushUrl} type="url" maxLength={500} spellCheck={false} />
        <SubmitButton disabled={pending} className="h-auto min-h-control max-w-full self-start whitespace-normal py-2">
          {labels.save}
        </SubmitButton>
      </form>
      <div className="flex flex-col items-start gap-2 border-t border-border pt-4">
        <p className="text-sm">
          <span className="font-medium">{labels.secret}:</span> {secretSet ? labels.secretSet : labels.secretMissing}
        </p>
        {secretSet ? (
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
                  {secretForm}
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
        ) : (
          <form action={action}>
            {secretForm}
            <SubmitButton variant="secondary" className="h-auto min-h-control max-w-full whitespace-normal py-2" disabled={pending}>
              {labels.create}
            </SubmitButton>
          </form>
        )}
      </div>
    </div>
  );
}
