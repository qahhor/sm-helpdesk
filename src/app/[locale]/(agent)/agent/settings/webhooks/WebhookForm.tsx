'use client';

import { useActionState, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { href, type Selection } from './directory';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Button, buttonVariants } from '@/ui/components/button';
import { FormField } from '@/ui/components/form-field';
import { saveWebhookAction, type WebhookFormState, type WebhookFormValues } from './actions';
import { type SecretLabels, SecretOnce } from './SecretOnce';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';

// Форма адреса вебхука (FR-ADM-11): название, адрес приёмника, подписки на события, включение. После создания
// форма сменяется секретом подписи, который портал показывает один раз. Тексты приходят свойствами.

export type WebhookFormLabels = {
  editor: Record<string, string>;
  name: string;
  nameHint: string;
  url: string;
  urlHint: string;
  events: string;
  eventsHint: string;
  enabled: string;
  submit: string;
  reauth: string;
  openEndpoint: string;
  /** Пределы длины названия и адреса: константы модуля, которые клиентская форма сама не импортирует. */
  nameMax: number;
  urlMax: number;
  secret: SecretLabels;
};

const START: WebhookFormState = {};

export function WebhookForm({
  endpointId,
  defaults,
  events,
  labels,
  reauthHref,
  selection,
  locale,
}: {
  /** Пусто: новый адрес. */
  endpointId?: string;
  defaults: WebhookFormValues;
  events: { value: string; label: string }[];
  labels: WebhookFormLabels;
  /** Вход заново с возвратом на эту страницу: для ошибки "вход не свежий". */
  reauthHref: string;
  selection: Selection;
  locale: string;
}) {
  const [state, action, pending] = useActionState(saveWebhookAction, START);
  // Правка формы: браузер предупредит при закрытии вкладки, пока она не отправлена (HDW1, У3; решение 0513).
  const [edited, setEdited] = useState(false);
  useUnsavedGuard(edited && !pending && !state.created);
  const [chosen, setChosen] = useState(defaults.events);
  const [enabled, setEnabled] = useState(defaults.isEnabled);
  const ui = labels.editor;
  if (state.created)
    return (
      <div className="flex flex-col gap-4">
        <SecretOnce secret={state.created.secret} labels={labels.secret} />
        <a href={'/' + locale + href({ ...selection, tab: 'log' }, state.created.endpointId)} className={buttonVariants({ variant: 'secondary', className: 'self-start' })}>
          {labels.openEndpoint}
        </a>
      </div>
    );
  const select = (next: string[]) => {
    setChosen(next);
    setEdited(true);
  };
  return (
    <form action={action} data-webhook-form="" className="@container flex min-w-0 flex-col gap-4"
      onChange={() => setEdited(true)} onReset={event => event.preventDefault()}>
      {endpointId && <input type="hidden" name="endpointId" value={endpointId} />}
      <input type="hidden" name="find" value={selection.find} />
      <input type="hidden" name="view" value={selection.view} />
      {state.error && (
        <FocusNotice trigger={state} className="scroll-mt-header">
          <Alert tone="danger">{state.error}
            {state.reauth && <a href={reauthHref} className="ms-1 font-semibold underline">{labels.reauth}</a>}
          </Alert>
        </FocusNotice>
      )}
      <h2 className="text-base font-semibold">{ui.connection}</h2>
      <div className="grid min-w-0 grid-cols-1 gap-4 @2xl:grid-cols-2">
        <FormField name="name" label={labels.name} hint={labels.nameHint} defaultValue={defaults.name} className="min-w-0" maxLength={labels.nameMax} required />
        <FormField name="url" label={labels.url} hint={labels.urlHint} defaultValue={defaults.url} type="url" inputMode="url" className="min-w-0"
          placeholder="https://service.example/hooks" autoComplete="off" spellCheck={false} maxLength={labels.urlMax} required />
      </div>
      <fieldset className="min-w-0 border-t border-border pt-2" aria-describedby="webhook-events-hint">
        <legend className="pe-3 text-base font-semibold">{labels.events}</legend>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-1">
          <span role="status" data-selection="" className="min-w-0 text-sm font-medium text-secondary-foreground">
            {chosen.length ? ui.selected + ' ' + chosen.length + ' / ' + events.length : ui.rules}
          </span>
          <div className="flex flex-wrap gap-1">
            <Button variant="ghost" size="small" data-select-all="" disabled={chosen.length === events.length} onClick={() => select(events.map(event => event.value))}>{ui.all}</Button>
            <Button variant="ghost" size="small" data-clear="" disabled={!chosen.length} onClick={() => select([])}>{ui.clear}</Button>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
          {events.map(event => (
            <label key={event.value} className="flex min-h-control min-w-0 cursor-pointer items-center gap-3 rounded-control border border-border px-3 py-2 text-sm hover:bg-accent has-checked:border-primary has-checked:bg-selected has-checked:text-selected-foreground">
              <input type="checkbox" name="events" value={event.value} checked={chosen.includes(event.value)} className="size-5 shrink-0 accent-primary"
                onChange={e => select(e.target.checked ? [...chosen, event.value] : chosen.filter(value => value !== event.value))} />
              <span className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
                <span className="font-medium">{event.label}</span>
                <code className="text-xs text-secondary-foreground">{event.value}</code>
              </span>
            </label>
          ))}
        </div>
        <p id="webhook-events-hint" className="mt-3 text-sm text-secondary-foreground">{labels.eventsHint}</p>
      </fieldset>
      <div className="border-t border-border pt-2">
        <label className="inline-flex min-h-control cursor-pointer items-center gap-3 text-sm font-medium">
          <input type="checkbox" name="isEnabled" checked={enabled} onChange={e => setEnabled(e.target.checked)} className="size-5 shrink-0 accent-primary" />
          {labels.enabled}
        </label>
        {!enabled && <p className="mt-1 rounded-control bg-label-orange-bg p-3 text-sm text-label-orange-fg">
          {endpointId && defaults.isEnabled ? ui.disabling : ui.disabled}
        </p>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton disabled={pending}>{labels.submit}</SubmitButton>
        <span className="min-w-0 flex-1 basis-52 text-sm text-secondary-foreground">{endpointId ? ui.afterEdit : ui.afterCreate}</span>
      </div>
    </form>
  );
}
