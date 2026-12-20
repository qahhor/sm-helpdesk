'use client';

import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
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

export function OrganizationChoices({
  orgs,
  search,
  hint,
}: {
  orgs: readonly (readonly [string, string])[];
  search: string;
  hint: string;
}) {
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState(new Set<string>());
  const query = filter.trim().toLowerCase();
  const matches = orgs.filter(([id, name]) => !picked.has(id) && name.toLowerCase().includes(query));
  const visible = [...orgs.filter(([id]) => picked.has(id)), ...matches.slice(0, 50)];
  return (
    <>
      {orgs.length > 50 && (
        <Label className="grid gap-1">
          {search}
          <Input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </Label>
      )}
      {matches.length > 50 && <p>{hint}</p>}
      {visible.map(([id, name]) => (
        <Label key={id} className="flex min-h-control items-center gap-2">
          <input
            type="checkbox"
            name="ids"
            value={id}
            checked={picked.has(id)}
            disabled={!picked.has(id) && picked.size >= 500}
            onChange={(event) => {
              const next = new Set(picked);
              if (event.target.checked) next.add(id);
              else next.delete(id);
              setPicked(next);
            }}
          />
          {name}
        </Label>
      ))}
    </>
  );
}

export function RefreshJobs({ label }: { label: string }) {
  const router = useRouter();
  return (
    <button type="button" className="justify-self-start underline" onClick={() => router.refresh()}>
      {label}
    </button>
  );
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
  const stop = useRef(false);
  const [progress, setProgress] = useState<{ received: number; total: number }>();
  async function send(form: FormData) {
    const file = form.get('csv');
    if (kind !== 'preview' || !(file instanceof File) || !file.size) return submitContact(form);
    if (file.size > 4194304) return 'invalid';
    let csv: string;
    try {
      csv = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      return 'invalid';
    }
    const [header, ...lines] = csv.trimEnd().split(/\r?\n/);
    if (lines.length > 10000 || lines.length === 0) return 'invalid';
    if (lines.length <= 500) return file.size > 262144 ? 'invalid' : submitContact(form);
    const parts: File[] = [];
    for (let at = 0; at < lines.length; at += 500) {
      const chunk = new File([[header, ...lines.slice(at, at + 500)].join('\n')], 'contacts.csv', { type: 'text/csv' });
      if (chunk.size > 262144) return 'invalid';
      parts.push(chunk);
    }
    form.set('kind', 'import.part');
    form.set('total', String(lines.length));
    stop.current = false;
    for (const [part, chunk] of parts.entries()) {
      if (stop.current) {
        const cancel = new FormData();
        cancel.set('kind', 'import.cancel');
        cancel.set('id', String(form.get('commandId')));
        return submitContact(cancel);
      }
      setProgress({ received: part * 500, total: lines.length });
      form.set('part', String(part));
      form.set('csv', chunk);
      const issue = await submitContact(form);
      if (issue) return issue;
    }
  }
  return (
    <form
      inert={session?.busy}
      onChange={(event) => {
        if (
          kind === 'save' &&
          (event.target instanceof HTMLInputElement ||
            event.target instanceof HTMLTextAreaElement ||
            event.target instanceof HTMLSelectElement) &&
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
        if (event.currentTarget.closest('[data-contact-panel]')) form.set('inline', '1');
        if (['save', 'ended', 'transfer', 'insert', 'changeScript'].includes(kind) && contactId) {
          const end = document.getElementById('finish-' + contactId);
          if (end instanceof HTMLFormElement) {
            const values = new FormData(end);
            for (const [k, value] of values) if (k.startsWith('action.')) form.set('draft.' + k, value);
            for (const field of ['summary', 'reason', 'promise', 'due', 'outcome', 'ownerId'])
              form.set('draft.' + field, values.get(field) ?? '');
          }
        }
        if (['finish', 'ended', 'transfer', 'insert', 'changeScript'].includes(kind) && contactId) {
          const progress = document.getElementById('steps-' + contactId);
          if (progress instanceof HTMLFormElement) {
            const marks = new FormData(progress);
            for (const field of ['path', 'checked', 'choice', 'surveySkip', 'identityMethod', 'stepKey', 'reply', 'bypass', 'recording', 'feedback', 'questions','agreementMessage']) {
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
            setError(await send(form));
          } catch (failure) {
            // Ошибки перехода Next.js должны дойти до маршрутизатора.
            if (!(failure instanceof TypeError)) throw failure;
            setError('network');
          } finally {
            setProgress(undefined);
            session?.setBusy(false);
          }
        });
      }}
    >
      <input type="hidden" name="kind" value={kind} />
      {children}
      {progress && (
        <div role="status" className="grid gap-2">
          <label>
            {errors.upload} {progress.received} / {progress.total}
            <progress value={progress.received} max={progress.total} />
          </label>
          {progress.received + 500 < progress.total && (
            <button
              type="button"
              className="justify-self-start underline"
              onClick={() => {
                stop.current = true;
              }}
            >
              {errors.stop}
            </button>
          )}
        </div>
      )}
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
