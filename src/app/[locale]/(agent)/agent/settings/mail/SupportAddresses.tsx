'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useState, useTransition } from 'react';
import type { InboundTestStatus } from '@/modules/hdn/api/mail-settings';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { inboundTestAction, saveSupportAction } from './actions';
import { FormFailure } from './FormFailure';
import { addressList } from './editor';

type Props = {
  addresses: { address: string; shown: boolean; test: InboundTestStatus }[];
  labels: Record<'title' | 'intro' | 'add' | 'remove' | 'shown' | 'save' | 'test' | 'empty' | 'pendingRemoval' | 'saveFirst' | 'select' | 'checkHint' | 'refresh', string>
    & { status: Record<InboundTestStatus, string> };
  reauth: string;
};

const TONE = { never: 'gray', waiting: 'orange', received: 'green' } as const;

export function SupportAddresses({ addresses, labels: l, reauth }: Props) {
  const [failure, save, pending] = useActionState(saveSupportAction, null);
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const original = addresses.find(item => item.shown)?.address ?? '';
  const [selected, setSelected] = useState(original);
  const [added, setAdded] = useState('');
  const [remove, setRemove] = useState<string[]>([]);
  const dirty = !!added.trim() || remove.length > 0 || selected !== original;
  const list = addressList(addresses.map(a => a.address), remove, added, selected);
  const chosen = typeof list === 'string' ? selected : list.find(a => a.shown)?.address;
  return (
    <Card asChild className="flex min-w-0 flex-col gap-4 p-4">
      <section aria-labelledby="mail-support" data-mail-support="">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="mail-support" className="text-base font-semibold">{l.title}</h2>
            <span className="text-sm tabular-nums text-secondary-foreground">{addresses.length} / 20</span>
          </div>
          <p className="text-sm text-secondary-foreground">{addresses.length ? l.intro : l.empty}</p>
        </div>
        {addresses.length > 0 && (
          <fieldset className="min-w-0">
            <legend className="text-sm font-medium">{l.select}</legend>
            <ul className="divide-y divide-border" aria-label={l.title}>
              {addresses.map(({ address, test }) => {
                const removing = remove.includes(address);
                return (
                  <li key={address} data-address={address} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                      <label className="flex min-h-control-small items-center gap-2 font-semibold">
                        <input type="radio" name="shown" form="save-addresses" value={address} disabled={removing || pending}
                          checked={!removing && address === chosen} onChange={() => setSelected(address)} className="size-4 shrink-0 accent-primary" />
                        <span className="wrap-anywhere">{address}</span>
                      </label>
                      <div className="flex flex-wrap gap-2 ps-6">
                        {removing ? <StatusLabel tone="danger">{l.pendingRemoval}</StatusLabel> : (
                          <>
                            {address === original && <StatusLabel tone="blue" className="whitespace-normal">{l.shown}</StatusLabel>}
                            <StatusLabel tone={TONE[test]} className="whitespace-normal">{l.status[test]}</StatusLabel>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <form action={inboundTestAction}>
                        <input type="hidden" name="address" value={address} />
                        <SubmitButton variant="secondary" size="small" disabled={dirty || pending} aria-label={l.test + ' ' + address}>{l.test}</SubmitButton>
                      </form>
                      <label className="flex min-h-control items-center gap-2 text-secondary-foreground">
                        <input form="save-addresses" type="checkbox" name="remove" value={address} aria-label={l.remove + ' ' + address}
                          checked={removing} disabled={pending} className="size-4 accent-primary"
                          onChange={e => setRemove(e.target.checked ? [...remove, address] : remove.filter(a => a !== address))} />
                        {l.remove}
                      </label>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 flex-1 basis-64 text-xs text-secondary-foreground">{dirty ? l.saveFirst : l.checkHint}</p>
              {addresses.some(a => a.test === 'waiting') && (
                <Button variant="secondary" size="small" disabled={dirty || pending || refreshing} aria-busy={refreshing}
                  onClick={() => startRefresh(() => router.refresh())}>{l.refresh}</Button>
              )}
            </div>
          </fieldset>
        )}
        <form id="save-addresses" action={save} onReset={event => event.preventDefault()} className="flex flex-col gap-3">
          {addresses.map(({ address }) => <input type="hidden" key={address} name="address" value={address} />)}
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
              <Label htmlFor="support-new">{l.add}</Label>
              <Input id="support-new" name="newAddress" type="email" autoComplete="off" readOnly={pending} maxLength={320} value={added}
                placeholder="support@example.com" onChange={e => setAdded(e.target.value)} />
            </div>
            <SubmitButton className="h-field max-w-full whitespace-normal">{l.save}</SubmitButton>
          </div>
          <FormFailure failure={failure} reauth={reauth} />
        </form>
      </section>
    </Card>
  );
}
