'use client';

import { useActionState, useState } from 'react';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { CopyButton } from '@/ui/components/copy-button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { connectWhatsAppAction, type CreateChannelState } from './actions';

// Подключение номера WhatsApp (веха C5; ТЗ 19.8, 19.16; решение 0270). Идентификаторы номера и бизнес-аккаунта из
// кабинета Meta, номер для ссылки wa.me. Адрес вебхука с ключом показывается один раз: его и проверочный код
// WHATSAPP_VERIFY_TOKEN администратор вводит в кабинете Meta.

export type ConnectWhatsAppLabels = {
  name: string;
  defaultName: string;
  phoneNumberId: string;
  wabaId: string;
  displayPhone: string;
  secretsTitle: string;
  secretsHint: string;
  invalidSecrets: string;
  idHint: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  submit: string;
  created: string;
  address: string;
  copy: string;
  copied: string;
  continue: string;
  continueHref: string;
  errors: Record<string, string>;
};

export function ConnectWhatsApp({ hubUrl, labels }: { hubUrl: string; labels: ConnectWhatsAppLabels }) {
  const [state, action] = useActionState<CreateChannelState, FormData>(connectWhatsAppAction, {});
  const [incomplete, setIncomplete] = useState(false);
  const address = state.created ? `${hubUrl}${state.created.webhookPath}` : null;
  return (
    <form key={state.values ? JSON.stringify(state) : 'start'} action={action} className="@container flex min-w-0 flex-col gap-3" data-whatsapp-connect-form=""
      onSubmit={event => {
        const fields = Array.from(event.currentTarget.querySelectorAll<HTMLInputElement>('input[type=password]'));
        const invalid = fields.some(field => field.value.trim()) && fields.find(field => field.value.trim().length < 8);
        if (!invalid) return;
        event.preventDefault();
        setIncomplete(true);
        invalid.focus();
      }}>
      {state.error && <FocusNotice trigger={state}><Alert tone="danger">{labels.errors[state.error] ?? labels.errors.invalid_input}</Alert></FocusNotice>}
      {address && (
        <div className="flex min-w-0 flex-col gap-3 rounded-control border border-border p-3" data-whatsapp-created="">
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
          <Label htmlFor="wa-name">{labels.name}</Label>
          <Input id="wa-name" name="name" required maxLength={100} defaultValue={state.values?.name ?? labels.defaultName} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="wa-display">{labels.displayPhone}</Label>
          <Input id="wa-display" name="displayPhone" required maxLength={20} inputMode="tel" defaultValue={state.values?.displayPhone} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="wa-phone-id">{labels.phoneNumberId}</Label>
          <Input id="wa-phone-id" aria-describedby="wa-id-hint" name="phoneNumberId" required maxLength={40} inputMode="numeric" defaultValue={state.values?.phoneNumberId} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="wa-waba">{labels.wabaId}</Label>
          <Input id="wa-waba" aria-describedby="wa-id-hint" name="wabaId" required maxLength={40} inputMode="numeric" defaultValue={state.values?.wabaId} />
        </div>
        <p id="wa-id-hint" className="text-caption text-secondary-foreground @xl:col-span-2">{labels.idHint}</p>
        {/* Секреты этого номера (решение 0340): все три или ни одного, тогда из окружения. На экран не возвращаются. */}
        <fieldset className="flex min-w-0 flex-col gap-2 rounded-control border border-border bg-card-soft p-3 @xl:col-span-2"
          aria-describedby="wa-secrets-hint" onInput={() => setIncomplete(false)}>
          <legend className="px-1 font-semibold">{labels.secretsTitle}</legend>
          <p id="wa-secrets-hint" className="text-xs text-muted-foreground">
            {labels.secretsHint}
          </p>
          {incomplete && <Alert tone="danger">{labels.invalidSecrets}</Alert>}
          <div className="grid min-w-0 gap-3 @2xl:grid-cols-3">
            {(['accessToken', 'appSecret', 'verifyToken'] as const).map((name) => (
              <div key={name} className="flex min-w-0 flex-col gap-1">
                <Label htmlFor={`wa-${name}`}>{labels[name]}</Label>
                <Input id={`wa-${name}`} name={name} type="password" autoComplete="off" maxLength={500} />
              </div>
            ))}
          </div>
        </fieldset>
      </div>
      {!address && <SubmitButton className="h-auto min-h-control max-w-full self-start whitespace-normal">{labels.submit}</SubmitButton>}
    </form>
  );
}
