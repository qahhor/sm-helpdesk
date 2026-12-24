'use client';

import { useActionState } from 'react';
import { Alert } from '@/ui/components/alert';
import { CopyButton } from '@/ui/components/copy-button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { type CreateChannelState, createTestChannelAction } from './actions';

// Новый аккаунт заглушки канала (веха C0, решение 0261, ответ 3): только вне production. Адрес вебхука с ключом
// показывается один раз из состояния формы: в базе только хеш ключа.

export type CreateTestChannelLabels = { title: string; hint: string; name: string; defaultName: string; submit: string; created: string; address: string; copy: string; copied: string; errors: Record<string, string> };

export function CreateTestChannel({ hubUrl, labels }: { hubUrl: string; labels: CreateTestChannelLabels }) {
  const [state, action] = useActionState<CreateChannelState, FormData>(createTestChannelAction, {});
  const address = state.created ? `${hubUrl}${state.created.webhookPath}` : null;
  return (
    <form action={action} className="flex flex-col gap-3" data-create-test-channel="">
      <div className="space-y-1">
        <h2 className="font-semibold">{labels.title}</h2>
        <p className="text-sm text-secondary-foreground">{labels.hint}</p>
      </div>
      {state.error && <Alert tone="danger">{labels.errors[state.error] ?? labels.errors.invalid_input}</Alert>}
      {address && (
        <div className="flex flex-col gap-2" data-test-channel-created="">
          <Alert tone="success">{labels.created}</Alert>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-secondary-foreground">{labels.address}:</span>
            <code data-webhook-address className="wrap-anywhere rounded-control bg-card-soft px-2 py-1">
              {address}
            </code>
            <CopyButton text={address} label={labels.copy} copiedLabel={labels.copied} />
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="test-channel-name">{labels.name}</Label>
          <Input id="test-channel-name" name="name" required maxLength={100} defaultValue={labels.defaultName} />
        </div>
        <SubmitButton variant="secondary" className="h-auto min-h-control max-w-full whitespace-normal">{labels.submit}</SubmitButton>
      </div>
    </form>
  );
}
