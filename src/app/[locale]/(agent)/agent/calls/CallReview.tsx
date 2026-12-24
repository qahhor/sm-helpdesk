'use client';

import { ArrowUpRight, Check, FilePlus2, Link2, NotebookPen, Search } from 'lucide-react';
import { useActionState, useId, useState, useSyncExternalStore } from 'react';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { Alert } from '@/ui/components/alert';
import { Button, buttonVariants } from '@/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { bindFromListAction, previewTargetAction } from './actions';
import { type CallLocation, ticketInput } from './journal';

type Labels = Record<'check' | 'other' | 'wrong' | 'confirm' | 'cancel' | 'close' | 'addSummary' | 'result' | 'new' |
  'handleTitle' | 'summaryTitle' | 'required' | 'typing' | 'error' | 'badNumber' | 'wait' | 'notFound' | 'handle' |
  'link' | 'ticketNumber' | 'summary' | 'notClient' | 'save', string>;

const subscribe = () => () => undefined;

// До запуска скриптов доступна обычная форма. После запуска проверяем тему перед привязкой.
// Итог хранится в этой строке и не стирается при ошибке или смене номера.
export function CallReview({ callId, context, location, linked, labels: l }: {
  callId: string; context: string; location: CallLocation; linked: number | null; labels: Labels;
}) {
  const enhanced = useSyncExternalStore(subscribe, () => true, () => false);
  const [state, submit, saving] = useActionState(bindFromListAction, null);
  const [text, setText] = useState('');
  const [summary, setSummary] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<{ number: number; title: string } | null>(null);
  const [reject, setReject] = useState(false);
  const id = useId();
  const trigger = linked ? l.addSummary : l.handle;
  const hidden = (
    <>
      <input type="hidden" name="callId" value={callId} />
      {Object.entries(location).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
    </>
  );
  const form = (
    <form action={submit} className="flex flex-col gap-3" data-call-row-bind="">
      {hidden}
      {linked || target ? (
        <>
          <input type="hidden" name="ticketNumber" value={linked ?? target?.number} />
          <div className="flex flex-wrap items-center gap-2 rounded-control bg-selected p-3 text-sm text-selected-foreground">
            <Link href={ticketPath(linked ?? target!.number)} target="_blank" rel="noopener" className="inline-flex items-center gap-1 font-semibold hover:underline">
              {formatTicketRef(linked ?? target!.number)}<ArrowUpRight className="size-4" aria-hidden />
            </Link>
            {target && <button type="button" disabled={saving} onClick={() => setTarget(null)} className="ms-auto min-h-control-small text-xs font-semibold text-link hover:underline">{l.other}</button>}
            {target && <span className="w-full wrap-anywhere">{target.title}</span>}
          </div>
        </>
      ) : (
        <>
          <Label htmlFor={id}>{l.ticketNumber}</Label>
          <Input id={id} name="ticketNumber" required />
        </>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id + '-summary'}>{l.summary}</Label>
        <Textarea id={id + '-summary'} name="summary" required={Boolean(linked)} maxLength={2000} readOnly={saving}
          value={summary} onChange={(event) => setSummary(event.target.value)} placeholder={l.typing} className="min-h-24" />
        <p className="text-xs text-secondary-foreground">{l.result}</p>
      </div>
      <SubmitButton className="self-end" disabled={enhanced && !!linked && !summary.trim()}>
        <Check className="size-4" aria-hidden />{linked ? l.save : l.link}
      </SubmitButton>
    </form>
  );
  if (!enhanced) return (
    <details open={!!state?.error}>
      <summary className="cursor-pointer font-semibold text-link">{trigger}</summary>
      {state?.error && <Alert tone="danger">{state.error}</Alert>}
      {form}
      {!linked && <Link href={`/agent/tickets/new?call=${callId}`} className="text-link">{l.new}</Link>}
      {!linked && <details><summary>{l.notClient}</summary><form action={submit}>{hidden}
        <input type="hidden" name="notClient" value="1" /><p>{l.wrong}</p><SubmitButton>{l.confirm}</SubmitButton>
      </form></details>}
    </details>
  );
  return (
    <Dialog onOpenChange={(open) => { if (!open) setReject(false); }}>
      <DialogTrigger asChild>
        <Button size="small" variant={linked ? 'ghost' : 'secondary'} className="min-h-control max-w-full gap-1.5 px-2 whitespace-normal text-link">
          {linked ? <NotebookPen aria-hidden className="size-4 shrink-0" /> : <Link2 aria-hidden className="size-4 shrink-0" />}
          {trigger}<span className="sr-only"> {context}</span>
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={l.close} className="max-w-lg p-4 tablet:p-5">
        <DialogTitle className="pe-9">{linked ? l.summaryTitle : l.handleTitle}</DialogTitle>
        <DialogDescription>{context}</DialogDescription>
        {state?.error && <Alert tone="danger">{state.error}</Alert>}
        {reject ? (
          <form action={submit} className="flex flex-col gap-4">
            {hidden}<input type="hidden" name="notClient" value="1" />
            <Alert tone="info">{l.wrong}</Alert>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" disabled={saving} onClick={() => setReject(false)}>{l.cancel}</Button>
              <SubmitButton variant="danger">{l.confirm}</SubmitButton>
            </div>
          </form>
        ) : linked || target ? form : (
          <form className="flex flex-col gap-2" onSubmit={async (event) => {
            event.preventDefault();
            if (checking) return;
            if (!ticketInput(text)) return setError(l.badNumber);
            setError('');
            setChecking(true);
            try {
              const item = await previewTargetAction(text);
              if (item) setTarget(item);
              else setError(l.notFound);
            } catch {
              setError(l.error);
            } finally {
              setChecking(false);
            }
          }}>
            <Label htmlFor={id}>{l.ticketNumber}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input id={id} value={text} maxLength={16} placeholder="SUP-1041" className="w-auto min-w-32 flex-1" required
                autoComplete="off" readOnly={checking} onChange={(event) => { setText(event.target.value); setError(''); }} />
              <SubmitButton disabled={checking}><Search className="size-4" aria-hidden />{checking ? l.wait : l.check}</SubmitButton>
            </div>
            <p className="text-xs text-secondary-foreground">{l.required}</p>
            {error && <Alert tone="danger">{error}</Alert>}
          </form>
        )}
        {!reject && !linked && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <Link className={buttonVariants({ variant: 'secondary', size: 'small' })} href={`/agent/tickets/new?call=${callId}`}>
              <FilePlus2 className="size-4" aria-hidden />{l.new}
            </Link>
            <Button type="button" variant="ghost" size="small" disabled={saving || checking} onClick={() => setReject(true)}>{l.notClient}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
