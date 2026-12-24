'use client';

import { useActionState } from 'react';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Checkbox } from '@/ui/components/checkbox';
import { CopyButton } from '@/ui/components/copy-button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { connectPbxAction, type CreateChannelState } from './actions';

// Подключение АТС (веха C6; ТЗ 19.11, 19.16; решение 0271). Домен АТС OnlinePBX, адреса, с которых АТС шлёт события,
// и звонок из обращения. Адрес вебхука с ключом показывается один раз: его администратор вводит в настройках
// вебхуков OnlinePBX. Страница не обновляется, пока адрес не перенесён: иначе он пропадёт.

export type ConnectPbxLabels = {
  name: string;
  defaultName: string;
  domain: string;
  domainHint: string;
  allowedIps: string;
  allowedIpsHint: string;
  originate: string;
  apiKey: string;
  apiKeyHint: string;
  submit: string;
  created: string;
  address: string;
  copy: string;
  copied: string;
  continue: string;
  continueHref: string;
  errors: Record<string, string>;
};

export function ConnectPbx({ hubUrl, labels }: { hubUrl: string; labels: ConnectPbxLabels }) {
  const [state, action] = useActionState<CreateChannelState, FormData>(connectPbxAction, {});
  const address = state.created ? `${hubUrl}${state.created.webhookPath}` : null;
  return (
    <form key={state.values ? JSON.stringify(state) : 'start'} action={action} className="@container flex min-w-0 flex-col gap-3" data-pbx-connect-form="">
      {state.error && <FocusNotice trigger={state}><Alert tone="danger">{labels.errors[state.error] ?? labels.errors.invalid_input}</Alert></FocusNotice>}
      {address && (
        <div className="flex min-w-0 flex-col gap-3 rounded-control border border-border p-3" data-pbx-created="">
          <Alert tone="success">{labels.created}</Alert>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-sm text-secondary-foreground">{labels.address}:</span>
            <code data-webhook-address className="w-full min-w-0 rounded-control bg-card-soft p-3 text-sm wrap-anywhere">
              {address}
            </code>
            <CopyButton text={address} label={labels.copy} copiedLabel={labels.copied} />
          </div>
          <a href={labels.continueHref} className={buttonVariants({ size: 'small', className: 'self-start' })}>
            {labels.continue}
          </a>
        </div>
      )}
      <div className="grid min-w-0 gap-3 @xl:grid-cols-2" hidden={address !== null}>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="pbx-name">{labels.name}</Label>
          <Input id="pbx-name" name="name" required maxLength={100} defaultValue={state.values?.name ?? labels.defaultName} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="pbx-domain">{labels.domain}</Label>
          <Input id="pbx-domain" name="domain" required maxLength={253} defaultValue={state.values?.domain} aria-describedby="pbx-domain-hint" />
          <p id="pbx-domain-hint" className="text-xs text-muted-foreground">
            {labels.domainHint}
          </p>
        </div>
        <div className="flex flex-col gap-1 @xl:col-span-2">
          <Label htmlFor="pbx-ips">{labels.allowedIps}</Label>
          <Input id="pbx-ips" name="allowedIps" maxLength={2000} defaultValue={state.values?.allowedIps} aria-describedby="pbx-ips-hint" />
          <p id="pbx-ips-hint" className="text-xs text-muted-foreground">
            {labels.allowedIpsHint}
          </p>
        </div>
        <div className="flex flex-col gap-1 @xl:col-span-2">
          <Label htmlFor="pbx-api-key">{labels.apiKey}</Label>
          <Input id="pbx-api-key" name="apiKey" type="password" autoComplete="off" maxLength={500} aria-describedby="pbx-api-key-hint" />
          <p id="pbx-api-key-hint" className="text-xs text-muted-foreground">
            {labels.apiKeyHint}
          </p>
        </div>
        <label className="inline-flex min-h-control items-center gap-3 rounded-control bg-card-soft p-3 text-sm @xl:col-span-2">
          <Checkbox name="originate" defaultChecked={state.values?.originate === 'on'} />
          {labels.originate}
        </label>
      </div>
      {!address && <SubmitButton className="h-auto min-h-control max-w-full self-start whitespace-normal">{labels.submit}</SubmitButton>}
    </form>
  );
}
