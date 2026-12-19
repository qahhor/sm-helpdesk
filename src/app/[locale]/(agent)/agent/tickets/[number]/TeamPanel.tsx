'use client';

import { UsersRound } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { Button } from '@/ui/components/button';
import { Checkbox } from '@/ui/components/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { teamList, teamMessages, teamUpdate } from './team-actions';

type Labels = Record<'title' | 'scope' | 'step' | 'draft' | 'link' | 'split' | 'task' | 'add' | 'share' | 'proposal' | 'use' |
  'occupied' | 'from' | 'noReply' | 'number' | 'connect' | 'remove' | 'empty' | 'message' | 'subject' | 'create' |
  'warning' | 'missing' | 'error' | 'refresh' | 'changed' | 'created' | 'loading' | 'close', string>;
type Section = 'step' | 'draft' | 'link' | 'split';

export function TeamPanel({ number, labels: t, writable }: { number: number; labels: Labels; writable: boolean }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<Section>('step');
  const [items, setItems] = useState<Awaited<ReturnType<typeof teamList>>>();
  const [choices, setChoices] = useState<Awaited<ReturnType<typeof teamMessages>>>();
  const [message, setMessage] = useState('');
  const [values, setValues] = useState({ draft: '', step: '', link: '', split: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<number | null>(null);
  const version = useRef(0);
  const value = values[view];
  const setValue = (next: string) => setValues((all) => ({ ...all, [view]: next }));
  const shown = items?.filter((item) => item.kind === view || (view === 'link' && item.kind === 'split'));
  const selected = choices?.find((item) => item.id === message);

  async function load(section: Section) {
    const id = ++version.current;
    setView(section);
    setError('');
    try {
      if (section === 'split') {
        setChoices(undefined);
        setMessage('');
        const rows = await teamMessages(number);
        if (id === version.current) setChoices(rows);
      } else {
        setItems(undefined);
        const rows = await teamList(number);
        if (id === version.current) setItems(rows);
      }
    } catch { if (id === version.current) setError(t.error); }
  }

  async function update(data: Parameters<typeof teamUpdate>[1]) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await teamUpdate(number, data);
      if (result.error) { setError(t[result.error]); return; }
      if (data.kind !== 'toggle' && data.kind !== 'remove') setValue('');
      setCreated(result.created ?? null);
      await load(result.created ? 'link' : view);
    } catch { setError(t.error); }
    finally { setBusy(false); }
  }

  function reply() {
    const el = document.querySelector<HTMLTextAreaElement>('#composer-body');
    return el?.form?.dataset.mode === 'reply' && el.form.querySelector<HTMLInputElement>('[name="number"]')?.value === String(number) && !el.disabled ? el : null;
  }

  function insertDraft(body: string) {
    const field = reply();
    if (!field || field.value) { setError(t.occupied); return; }
    field.dispatchEvent(new CustomEvent('hub:load-shared-reply', { detail: body }));
    changeOpen(false);
    requestAnimationFrame(() => field.focus());
  }

  function changeOpen(next: boolean) {
    if (busy) return;
    setOpen(next);
    if (next) void load('step');
    else {
      version.current++;
      setItems(undefined);
      setChoices(undefined);
      setCreated(null);
      setValues({ draft: '', step: '', link: '', split: '' });
      setError('');
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="small" aria-label={t.title} title={t.title}>
          <UsersRound aria-hidden className="size-4" /><span className="max-wide:sr-only">{t.title}</span>
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t.close} className="text-sm max-tablet:gap-3 max-tablet:p-4" onKeyDown={(event) => event.stopPropagation()}>
        <DialogTitle className="pe-8">{t.title} · {formatTicketRef(number)}</DialogTitle>
        <DialogDescription>{t.scope}</DialogDescription>
        <div className="flex flex-wrap gap-1">
          {(['step','draft','link','split'] as const).map((key) => (key !== 'split' || writable) && (
            <Button key={key} variant={view === key ? 'secondary' : 'ghost'} size="small" disabled={busy} aria-pressed={view === key}
              onClick={() => { setCreated(null); void load(key); }}>{t[key]}</Button>
          ))}
        </div>
        {error && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-control bg-card-soft p-3 text-secondary-foreground">{error}
          {(error === t.error || error === t.changed) && <Button size="small" variant="secondary" disabled={busy} onClick={() => void load(view)}>{t.refresh}</Button>}</div>}
        {created && <p role="status">{t.created} <Link className="font-semibold text-link underline" href={ticketPath(created)}>{formatTicketRef(created)}</Link></p>}
        {view !== 'split' && <div className="flex flex-col gap-2 max-tablet:shrink-0 tablet:min-h-0 tablet:overflow-y-auto">
          {!shown && !error && <p role="status">{t.loading}</p>}
          {shown?.length === 0 && <p className="py-3 text-muted-foreground">{t.empty}</p>}
          {shown?.map((item) => (
            <div key={item.id} className="flex flex-col gap-2 rounded-control border border-border p-3 wrap-anywhere">
              {item.target ? <Link href={ticketPath(item.target)} className="font-semibold text-link hover:underline">{formatTicketRef(item.target)} · {item.title}</Link>
                : item.kind === 'step' ? <label className="flex items-start gap-3">
                  <Checkbox className="mt-1" checked={item.done} disabled={!writable || busy}
                    onChange={() => void update({ kind: 'toggle', id: item.id, done: !item.done })} />
                  <span className={item.done ? 'text-muted-foreground line-through' : ''}>{item.body}</span>
                </label> : <p className="whitespace-pre-wrap">{item.body}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <span className="me-auto text-xs text-muted-foreground">{[item.author, item.when].filter(Boolean).join(' · ')}</span>
                {writable && item.kind === 'draft' && <Button size="small" variant="secondary" disabled={busy} onClick={() => insertDraft(item.body ?? '')}>{t.use}</Button>}
                {writable && item.kind !== 'split' && item.own && <Button size="small" variant="ghost" disabled={busy}
                  onClick={() => void update({ kind: 'remove', id: item.id })}>{t.remove}</Button>}
              </div>
            </div>
          ))}
        </div>}
        {writable && <form className="flex flex-col gap-3 border-t border-border pt-3" onSubmit={(event) => {
          event.preventDefault();
          void update(view === 'split' ? { kind: view, title: value, message } : view === 'link' ?
            { kind: view, target: value.trim().replace(/^SUP-/i, '') } : { kind: view, body: value });
        }}>
          {view === 'split' && <>
            <p>{t.warning}</p>
            {!choices && !error && <p role="status">{t.loading}</p>}
            {choices?.length === 0 && <p>{t.missing}</p>}
            <select className="h-control w-full min-w-0 rounded-control border border-input bg-card px-2" aria-label={t.message} value={message} required disabled={busy}
              onChange={(event) => setMessage(event.target.value)}>
              <option value="">{t.message}</option>
              {choices?.map((item) => <option key={item.id} value={item.id}>{item.when} · {item.body.slice(0, 80)}</option>)}
            </select>
            {selected && <p className="max-h-48 overflow-auto whitespace-pre-wrap rounded-control bg-card-soft p-3 wrap-anywhere">{selected.body}</p>}
          </>}
          {view === 'draft' ? <>
            <textarea className="w-full rounded-control border border-input bg-card p-3" rows={4} maxLength={5000} required disabled={busy}
              value={value} onChange={(event) => setValue(event.target.value)} aria-label={t.proposal} placeholder={t.proposal} />
            <Button variant="ghost" size="small" disabled={busy || !!value} onClick={() => {
              const body = reply()?.value;
              if (!body?.trim() || body.length > 5000) { setError(t.noReply); return; }
              setError('');
              setValue(body);
            }}>{t.from}</Button>
          </> : <Input value={value} required disabled={busy} maxLength={view === 'split' ? 200 : 300} onChange={(event) => setValue(event.target.value)}
            placeholder={view === 'step' ? t.task : view === 'link' ? t.number : t.subject}
            aria-label={view === 'step' ? t.task : view === 'link' ? t.number : t.subject} />}
          <SubmitButton disabled={busy || !value.trim() || (view === 'split' && !selected)}>
            {view === 'draft' ? t.share : view === 'step' ? t.add : view === 'link' ? t.connect : t.create}
          </SubmitButton>
        </form>}
      </DialogContent>
    </Dialog>
  );
}
