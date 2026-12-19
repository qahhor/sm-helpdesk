'use client';

import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { submitContact } from './actions';

/** На каждый разговор один таймер и одна выполняемая команда. Данные остаются в форме до ответа сервера. */
const Session = createContext<{
  busy: boolean;
  setBusy: (value: boolean) => void;
  schedule: (form?: HTMLFormElement) => void;
} | null>(null);
export function ConversationForms({ children }: { children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function schedule(form?: HTMLFormElement) {
    clearTimeout(timer.current);
    if (form)
      timer.current = setTimeout(() => {
        if (form.isConnected) form.requestSubmit();
      }, 1800);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  return <Session.Provider value={{ busy, setBusy, schedule }}>{children}</Session.Provider>;
}

export function Form({
  contactId,
  kind,
  label,
  errors,
  children,
}: {
  contactId?: string;
  kind: string;
  label: string;
  errors: Record<string, string>;
  children: ReactNode;
}) {
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const session = useContext(Session);
  return (
    <form
      inert={session?.busy}
      onChange={(event) => {
        if (
          kind === 'save' &&
          (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) &&
          event.target.name !== 'choice'
        )
          session?.schedule(event.currentTarget);
        else if (kind === 'finish' && contactId) {
          const steps = document.getElementById('steps-' + contactId);
          if (steps instanceof HTMLFormElement) session?.schedule(steps);
        } else if (kind === 'save') session?.schedule();
      }}
      id={
        kind === 'save' && contactId ? 'steps-' + contactId : kind === 'finish' && contactId ? 'finish-' + contactId : undefined
      }
      className="grid min-w-0 gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending || session?.busy) return;
        session?.schedule();
        if (!navigator.onLine) {
          setError('network');
          return;
        }
        const form = new FormData(event.currentTarget);
        if ((kind === 'save' || kind === 'ended') && contactId) {
          const end = document.getElementById('finish-' + contactId);
          if (end instanceof HTMLFormElement) {
            const values = new FormData(end);
            for (const field of ['summary', 'reason', 'promise', 'due', 'outcome', 'ownerId'])
              form.set('draft.' + field, values.get(field) ?? '');
          }
        }
        if ((kind === 'finish' || kind === 'ended') && contactId) {
          const progress = document.getElementById('steps-' + contactId);
          if (progress instanceof HTMLFormElement) {
            const marks = new FormData(progress);
            for (const field of ['path', 'checked', 'choice', 'surveySkip']) {
              for (const value of marks.getAll(field)) form.append(field, value);
            }
            for (const [key, value] of marks) if (key.startsWith('skip.')) form.append(key, value);
            form.set('includeProgress', '1');
          }
        }
        setError(undefined);
        session?.setBusy(true);
        start(async () => {
          try {
            setError(await submitContact(form));
          } catch (failure) {
            // Ошибки перехода Next.js должны дойти до маршрутизатора.
            if (!(failure instanceof TypeError)) throw failure;
            setError('network');
          } finally {
            session?.setBusy(false);
          }
        });
      }}
    >
      <input type="hidden" name="kind" value={kind} />
      {children}
      {error && <Alert tone="danger">{errors[error]}</Alert>}
      {error === 'changed' && session && (
        <button type="button" className="justify-self-start underline" onClick={() => window.location.reload()}>
          {errors.refresh}
        </button>
      )}
      <SubmitButton className="max-w-full justify-self-start whitespace-normal" disabled={pending} aria-busy={pending}>
        {label}
      </SubmitButton>
    </form>
  );
}
